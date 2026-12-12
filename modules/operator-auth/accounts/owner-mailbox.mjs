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

// Run both writes inside the session transaction. The same guarded selection
// must still identify the current owner when the local authority is issued.
function mailboxWrites(select, args) {
  return [[`INSERT INTO oa_owner_mailboxes(operator_id,operator_version,email)
    ${select}
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version,email=excluded.email`, args],
  [`INSERT INTO oa_local_mail_authority(operator_id,operator_version)
    SELECT id,version FROM (${select}) WHERE true
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version`, args]];
}

export async function recordOwnerMailbox(store, sessionId, email) {
  if (!email || !await store.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_local_mail_authority'")) return [];
  return mailboxWrites(`SELECT o.id,o.version,o.email FROM oa_sessions s
    JOIN oa_mail_proof_owner o ON o.id=s.operator_id AND o.version=s.operator_version
    WHERE s.id=? AND o.email=?`, [sessionId, email]);
}

// Native adapters call this after checking and consuming the owner's proof in
// the same D1 batch that issues the session.
export function verifiedOwnerMailboxStatements(db, { id, version }, verifiedOwnerEmail) {
  if (!verifiedOwnerEmail) return [];
  return mailboxWrites('SELECT id,version,email FROM oa_mail_proof_owner WHERE id=? AND version=? AND email=?',
    [id, version, verifiedOwnerEmail]).map(([sql,args]) => db.prepare(sql).bind(...args));
}
