import { restoreBoundMailboxes } from './accounts/owner-mailbox.mjs';

export async function reserveProof(store, mode, key, window, email, generationSql) {
  // The walk relay checks the destination against the verified Business owner.
  if (mode === 'recorder' && generationSql === undefined) return store.first('INSERT OR IGNORE INTO oa_limits(key,window,count) VALUES(?,?,1) RETURNING key', [key, window]);
  if (generationSql !== undefined) {
    if (!await store.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_owner_mailboxes'")) return false;
    const owners = restoreBoundMailboxes('SELECT id,version,email FROM oa_mail_proof_owner WHERE email=?', generationSql);
    return store.first(`INSERT OR IGNORE INTO oa_limits(key,window,count)
      SELECT ?,?,1 FROM (${owners}) o JOIN oa_owner_mailboxes m
      ON m.operator_id=o.id AND m.operator_version=o.version AND m.email=o.mailbox
      RETURNING key`, [key, window, email]);
  }
  const authority = await store.first("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oa_owner_mailboxes','oa_local_mail_authority')");
  if (authority.n !== 2) return false;
  return store.first(`INSERT OR IGNORE INTO oa_limits(key,window,count)
    SELECT ?,?,1 FROM oa_local_mail_authority a
    JOIN oa_owner_mailboxes m ON m.operator_id=a.operator_id AND m.operator_version=a.operator_version
    JOIN oa_mail_proof_owner o ON o.id=m.operator_id AND o.version=m.operator_version AND o.email=m.email
    WHERE o.email=? RETURNING key`, [key, window, email]);
}
