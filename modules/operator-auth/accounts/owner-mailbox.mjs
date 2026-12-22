import { trustedEmail } from '../identity/principal.mjs';
import { demoEffectsEnabled } from '../../demo/effects.mjs';

export function verifiedPrincipalMailbox(config, person, principal, clock) {
  if (!config.local && !demoEffectsEnabled() && person.owner && person.email === config.OWNER_EMAIL &&
      !principal.amr?.includes('dev') && trustedEmail(principal, clock()) === person.email) return person.email;
}

export function verifiedLinkMailbox(config, link, owner) {
  if (owner && !config.local && !demoEffectsEnabled() && link.kind === 'magic' && !link.dev &&
      link.email === config.OWNER_EMAIL) return link.email;
}

// Evaluate the edition's durable restore generation inside the statement that
// consumes it. An absent, ambiguous or invalid generation yields no owner.
export function restoreBoundMailboxes(owners, generationSql) {
  return `SELECT owner.id,owner.version,owner.email,
    json_array('confirmed-mailbox/2',owner.email,state.generation) AS mailbox
    FROM (${owners}) owner CROSS JOIN
      (SELECT min(generation) AS generation FROM (${generationSql}) HAVING count(*)=1) state
    WHERE typeof(state.generation)='integer' AND state.generation>=0`;
}

// The session transaction issues either a restore-bound mailbox or the
// ordinary mailbox and its installation-local authority row.
function mailboxWrites(select, args, generationSql) {
  const tagged = generationSql !== undefined;
  const mailbox = tagged
    ? `SELECT id,version,mailbox FROM (${restoreBoundMailboxes(select, generationSql)}) WHERE true`
    : select;
  const write = [`INSERT INTO oa_owner_mailboxes(operator_id,operator_version,email)
    ${mailbox}
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version,email=excluded.email`, args];
  if (tagged) return [write];
  return [write, [`INSERT INTO oa_local_mail_authority(operator_id,operator_version)
    SELECT id,version FROM (${select}) WHERE true
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version`, args]];
}

export async function recordOwnerMailbox(store, sessionId, email) {
  const sql = store.ownerMailRestoreGenerationSql;
  const table = sql === undefined ? 'oa_local_mail_authority' : 'oa_owner_mailboxes';
  if (!email || !await store.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [table])) return [];
  return mailboxWrites(`SELECT o.id,o.version,o.email FROM oa_sessions s
    JOIN oa_mail_proof_owner o ON o.id=s.operator_id AND o.version=s.operator_version
    WHERE s.id=? AND o.email=?`, [sessionId, email], sql);
}

// Native adapters call this after checking and consuming the owner's proof in
// the same D1 batch that issues the session.
export function verifiedOwnerMailboxStatements(db, { id, version }, verifiedOwnerEmail, generationSql) {
  if (!verifiedOwnerEmail) return [];
  return mailboxWrites('SELECT id,version,email FROM oa_mail_proof_owner WHERE id=? AND version=? AND email=?',
    [id, version, verifiedOwnerEmail], generationSql).map(([sql,args]) => db.prepare(sql).bind(...args));
}
