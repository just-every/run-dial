import { retireD1ImportCustody, type D1FieldRedaction, type D1Sql } from '../../../../modules/import-kit/src/d1/index.ts';
import { readonlyChecks } from '../../../../modules/import-kit/src/d1/database.ts';
import { retirementScope, headerAbsence } from '../../../../modules/import-kit/src/d1/retirement-scope.ts';
import type { SessionRecord } from '../operators';
import { ErasureRepository, erasurePortability, erasureAuthority } from '../erasure';
import { ErasureError, toD1Sql } from '../../../modules/erasure/index.mjs';
import { importContext } from './service';
import { importPersonValues, personInvitees, type PersonSource } from './person-values';
import { acuityErasureUri, recordErasedInvitees } from './erased-invitees';

/** Personal deletion, custody changes and the real restore checkpoint commit together. */
export async function eraseImportedBooking(db: D1Database, id: string, session: SessionRecord, secret: string) {
  const marker = await db.prepare("SELECT b.invitee_email AS email FROM move_in_targets m JOIN bookings b ON b.id=m.id WHERE m.kind='booking' AND m.id=?").bind(id).first<{ email: string }>();
  if (!marker) return undefined;
  const person = await importPersonValues(db, marker.email, session, id);
  const context = { ...importContext(db, session), originalErasurePolicy: 'withdraw-all-job-artifacts' as const };
  return new ErasureRepository(db, secret).booking(id, session, async statements => {
    const fence = await erasurePortability(db);
    const matching=new Set(person.bookingErasureUris);
    const related=matching.size?{source:(source:Parameters<typeof personInvitees>[0])=>personInvitees(source,marker.email).some(invitee=>{
      const uri=acuityErasureUri(invitee);
      return uri&&matching.has(uri);
    })}:undefined;
    await retireD1ImportCustody({ target: { kind: 'booking', id }, values: person.values, related },
      [...recordErasedInvitees(context.destination,person.bookingErasureUris),...statements], context, (await fence.redactionStatements()).map(toD1Sql));
  });
}

/** Rejected, past and undone sources still belong to the person even without a
 * live native booking. The stable booking identity is the importer's identity. */
export async function erasePersonSourceCustody(db: D1Database, email: string, sources: PersonSource[], values: string[], session: SessionRecord, kind: 'booking'|'client' = 'booking') {
  const context = { ...importContext(db, session), originalErasurePolicy: 'withdraw-all-job-artifacts' as const };
  for (const {id,sourceId,erasureUris} of sources) {
    const fence = await erasurePortability(db);
    const marker: D1Sql[] = kind === 'client' ? [{sql:"DELETE FROM move_in_targets WHERE kind='client' AND id=? AND NOT EXISTS(SELECT 1 FROM client_profiles WHERE id=?)",params:[id,id]}] : [];
    await retireD1ImportCustody({ target: { kind, id }, values,
      related: { source: source => source.kind === kind && source.sourceId === sourceId && (kind === 'client' || personInvitees(source, email).length > 0) } }, [...recordErasedInvitees(context.destination,erasureUris),...marker], context, (await fence.redactionStatements()).map(toD1Sql));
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
export async function finishPersonCustody(db: D1Database, email: string | string[], values: string[], statements: D1Sql[], session: SessionRecord, clientTarget?: PersonSource) {
  // Imports may have been created after the first person scan or between native
  // deletions. Recheck before completing, then fence the exact destination job
  // set and fingerprints in the receipt transaction so a later import aborts it.
  const custody = await Promise.all((Array.isArray(email) ? email : [email]).map(address=>importPersonValues(db,address,session)));
  if (custody.some(item=>item.hasCustody||item.clients.some(client=>client.id!==clientTarget?.id))) throw new ErasureError('erasure_incomplete', 503);
  const custodyGuards = custody.flatMap(item=>item.guards);
  const context = importContext(db, session), scope = await retirementScope(db, context.destination, values);
  if (clientTarget) {
    const fence = await erasurePortability(db), checkpoint = (await fence.redactionStatements()).map(toD1Sql);
    await retireD1ImportCustody({target:{kind:'client',id:clientTarget.id},values,
      related:{source:source=>source.kind==='client'&&source.sourceId===clientTarget.sourceId}},
      [...custodyGuards,...recordErasedInvitees(context.destination,clientTarget.erasureUris),...statements], {...context,originalErasurePolicy:'withdraw-all-job-artifacts'}, checkpoint);
  } else if (scope.jobs.length || scope.streams.length || scope.stages.length || scope.anchors.length) {
    const fence = await erasurePortability(db), checkpoint = (await fence.redactionStatements()).map(toD1Sql);
    await retireD1ImportCustody({ values }, [...custodyGuards, ...statements], context, checkpoint);
  } else {
    const guards = [...custodyGuards, ...readonlyChecks(headerAbsence(context.destination, values))];
    const writes: D1Sql[] = [...guards, ...statements, ...guards, erasureAuthority(session)];
    await db.batch(writes.map(statement => db.prepare(statement.sql).bind(...statement.params ?? [])));
  }
}
