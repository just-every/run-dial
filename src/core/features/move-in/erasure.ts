import { retireD1ImportCustody, type D1FieldRedaction, type D1Sql } from '../../../../modules/import-kit/src/d1/index.ts';
import type { SourceRecord } from '../../../../modules/import-kit/src/types.ts';
import { loadPlans } from '../../../../modules/import-kit/src/d1/plans.ts';
import { exactRows } from '../../../../modules/import-kit/src/d1/sets.ts';
import { readonlyChecks } from '../../../../modules/import-kit/src/d1/database.ts';
import { retirementScope, headerAbsence } from '../../../../modules/import-kit/src/d1/retirement-scope.ts';
import type { SessionRecord } from '../operators';
import { ErasureRepository, erasurePortability, erasureAuthority } from '../erasure';
import { ErasureError, toD1Sql } from '../../../modules/erasure/index.mjs';
import { importContext } from './service';
import { importPersonValues, personInvitees } from './person-values';
import { stableId } from './model';
import { receiptRedactions } from './receipt-erasure';
import { recordErasedInvitees } from './erased-invitees';

/** Personal deletion, custody changes and the real restore checkpoint commit together. */
export async function eraseImportedBooking(db: D1Database, id: string, session: SessionRecord, secret: string) {
  const marker = await db.prepare("SELECT b.invitee_email AS email FROM move_in_targets m JOIN bookings b ON b.id=m.id WHERE m.kind='booking' AND m.id=?").bind(id).first<{ email: string }>();
  if (!marker) return undefined;
  const person = await importPersonValues(db, marker.email, session, id);
  const context = { ...importContext(db, session), originalErasurePolicy: 'withdraw-all-job-artifacts' as const };
  return new ErasureRepository(db, secret).booking(id, session, async statements => {
    const fence = await erasurePortability(db);
    await retireD1ImportCustody({ target: { kind: 'booking', id }, values: person.values, ...(person.receiptFields.length?{related:{fields:person.receiptFields}}:{}) }, statements, context, (await fence.redactionStatements()).map(toD1Sql));
  });
}

/** Rejected, past and undone sources still belong to the person even without a
 * live native booking. The stable booking identity is the importer's identity. */
export async function erasePersonSourceCustody(db: D1Database, email: string, sources: {sourceId:string; fields:D1FieldRedaction[]}[], values: string[], session: SessionRecord) {
  const context = { ...importContext(db, session), originalErasurePolicy: 'withdraw-all-job-artifacts' as const };
  for (const {sourceId,fields} of sources) {
    const fence = await erasurePortability(db);
    await retireD1ImportCustody({ target: { kind: 'booking', id: stableId(sourceId) }, values,
      related: { fields, source: source => source.sourceId === sourceId && personInvitees(source, email).length > 0 } }, [], context, (await fence.redactionStatements()).map(toD1Sql));
  }
}

/** A person who is one invitee of another person's imported booking (a
 * cancelled guest) leaves that record by field redaction: their invitee leaves
 * leave every payload, before-image and original, while the peer's effects,
 * resume and undo stay. Their opaque invitee identity refuses a later replay. */
export async function erasePersonSharedCustody(db: D1Database, values: string[], fields: D1FieldRedaction[], invitees: string[], session: SessionRecord) {
  if (!fields.length) return;
  const context = { ...importContext(db, session), originalErasurePolicy: 'withdraw-all-job-artifacts' as const };
  const fence = await erasurePortability(db);
  await retireD1ImportCustody({ values, related: { fields } }, recordErasedInvitees(context.destination, invitees), context, (await fence.redactionStatements()).map(toD1Sql));
}

/** A person can exist only in a header. No artificial target is invented: the
 * kit retires that header's closure with the final native receipt writes. If
 * there is no such custody, absence guards keep those writes fail-closed. */
export async function finishPersonCustody(db: D1Database, email: string | string[], values: string[], statements: D1Sql[], session: SessionRecord) {
  // Imports may have been created after the first person scan or between native
  // deletions. Recheck before completing, then fence the exact destination job
  // set and fingerprints in the receipt transaction so a later import aborts it.
  const custody = await Promise.all((Array.isArray(email) ? email : [email]).map(address=>importPersonValues(db,address,session)));
  if (custody.some(item=>item.hasCustody)) throw new ErasureError('erasure_incomplete', 503);
  const custodyGuards = custody.flatMap(item=>item.guards);
  const context = importContext(db, session), scope = await retirementScope(db, context.destination, values);
  if (scope.jobs.length || scope.streams.length || scope.stages.length || scope.anchors.length) {
    const fence = await erasurePortability(db), checkpoint = (await fence.redactionStatements()).map(toD1Sql);
    await retireD1ImportCustody({ values }, [...custodyGuards, ...statements], context, checkpoint);
  } else {
    const guards = [...custodyGuards, ...readonlyChecks(headerAbsence(context.destination, values))];
    const writes: D1Sql[] = [...guards, ...statements, ...guards, erasureAuthority(session)];
    await db.batch(writes.map(statement => db.prepare(statement.sql).bind(...statement.params ?? [])));
  }
}

/** Remove a moved member's private Calendly custody in the native operator erasure transaction. */
export async function eraseImportedOperator(
 db:D1Database,target:{id:string;email:string},actor:{id:string;sessionId:string},statements:D1Sql[],
 fence:Awaited<ReturnType<typeof erasurePortability>>,
){
 const marker=await db.prepare("SELECT 1 FROM move_in_targets WHERE kind='member' AND id=?").bind(target.id).first();
 const email=target.email.trim().toLowerCase();
 const belongs=(source:SourceRecord)=>{
  const raw=(source.payload as {raw?:{user?:{email?:string}}}).raw;
  return source.kind==='member'&&raw?.user?.email?.trim().toLowerCase()===email;
 };
 const jobs=(await db.prepare("SELECT id,fingerprint,plan_json FROM ik_jobs WHERE destination='dial'").all<{id:string;fingerprint:string;plan_json:string}>()).results;
 const plans=await loadPlans(jobs,db);
 const members=[...plans.values()].flatMap(plan=>plan.entries.filter(entry=>!entry.erased&&belongs(entry.source)));
 const guards=readonlyChecks(exactRows('ik_jobs',['id','fingerprint'],jobs,{sql:'destination=?',params:['dial']}));
 statements.unshift(...guards);
 if(!marker&&!members.length)return false;
 const id=marker?target.id:stableId(members[0].source.sourceId);
 const context={...importContext(db,{...actor,email:'',expiresAt:''}),originalErasurePolicy:'withdraw-all-job-artifacts' as const};
 await retireD1ImportCustody({target:{kind:'member',id},values:[target.email],related:{source:belongs,fields:receiptRedactions(plans.values(),new Set(members.map(member=>member.source.sourceId)))}},[
  ...statements,{sql:"DELETE FROM move_in_targets WHERE kind='member' AND id=?",params:[target.id]},
 ],context,(await fence.redactionStatements()).map(toD1Sql));
 return true;
}
