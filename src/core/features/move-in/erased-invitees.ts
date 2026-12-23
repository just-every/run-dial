import type { D1ImportContext, D1Sql, ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import { sourceIdentity } from '../../../../modules/import-kit/src/provenance/identity.ts';
import { jsonChunks } from '../../../../modules/import-kit/src/d1/sets.ts';
import { ownName, waitsFor } from './not-held';
import { namespace } from './source';

// An invitee erased from another person's booking keeps only this opaque
// tombstone, beside the kit's erased source identities, so a later upload of a
// saved export that still holds them is refused like an erased booking.
export const inviteeIdentity = (destination: string, uri: string) => sourceIdentity(destination, namespace, 'invitee', uri);

export const recordErasedInvitees = (destination: string, uris: string[]): D1Sql[] =>
  uris.map(uri => ({ sql: 'INSERT OR IGNORE INTO ik_d1_erased_sources(destination,identity) VALUES(?,?)', params: [destination, inviteeIdentity(destination, uri)] }));

/** A visit Dial could not take is saved under a new name by each capture, so the kit does not know it again: its own name is kept. */
const visitIdentity = (destination: string, visit: string) => sourceIdentity(destination, namespace, 'booking', visit);
export const recordErasedVisit = (destination: string, visit: string): D1Sql[] =>
  [{ sql: 'INSERT OR IGNORE INTO ik_d1_erased_sources(destination,identity) VALUES(?,?)', params: [destination, visitIdentity(destination, visit)] }];

function planIdentities(plan: ImportPlan) {
  const identities = new Set<string>();
  for (const record of plan.source.records) {
    if (record.kind !== 'booking') continue;
    if (waitsFor(record)) identities.add(visitIdentity(plan.destination, ownName(record.sourceId)));
    const invitees = (record.payload as { raw?: { invitees?: { uri?: unknown }[] } }).raw?.invitees ?? [];
    for (const invitee of invitees) if (typeof invitee.uri === 'string') identities.add(inviteeIdentity(plan.destination, invitee.uri));
  }
  return [...identities];
}

const absent = (destination: string, chunk: string): D1Sql => ({ sql: 'NOT EXISTS(SELECT 1 FROM ik_d1_erased_sources WHERE destination=? AND identity IN (SELECT value FROM json_each(?)))', params: [destination, chunk] });

async function refuseErased(destination: string, identities: string[], db: D1Database) {
  for (const chunk of jsonChunks(identities)) {
    const predicate = absent(destination, chunk);
    if (!(await db.prepare(`SELECT ${predicate.sql} AS clear`).bind(...predicate.params!).first<{ clear: number }>())?.clear) throw new Error('This saved source contains erased personal data and cannot be replayed.');
  }
}

/** Checks the upload's own invitees, before any stored plan is reused: a field
 * redaction leaves the peer's job live, so a replay must not answer "already here". */
export const guardErasedInvitees = (destination: string, uris: string[], db: D1Database) =>
  refuseErased(destination, [...new Set(uris)].map(uri => inviteeIdentity(destination, uri)), db);
/** Checks what a reviewed plan would save, visits Dial cannot take among it. */
export const guardErasedPlan = (plan: ImportPlan, db: D1Database) => refuseErased(plan.destination, planIdentities(plan), db);

/** The same fact inside atomic job creation: an erasure between review and apply aborts the apply. */
export function fenceErasedInvitees(context: D1ImportContext, plan: ImportPlan): D1ImportContext {
  const predicates = jsonChunks(planIdentities(plan)).map(chunk => absent(plan.destination, chunk));
  if (!predicates.length) return context;
  return { ...context, authorization: { ...context.authorization, predicate(action, destination) {
    const authority = context.authorization.predicate(action, destination);
    return { sql: [`(${authority.sql})`, ...predicates.map(item => `(${item.sql})`)].join(' AND '), params: [...authority.params ?? [], ...predicates.flatMap(item => item.params ?? [])] };
  } } };
}
