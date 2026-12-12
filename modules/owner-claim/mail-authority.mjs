import { recordOwnerMailbox } from '../operator-auth/accounts/owner-mailbox.mjs';
import { AuthStore } from '../operator-auth/accounts/store.mjs';
import { demoEffectsEnabled } from '../demo/effects.mjs';

// Called only inside verified installation-grant admission. Both witnesses
// commit with the bootstrap session, pinned provider and consumed grant.
export async function localGrantStatements(db, claim, config, session) {
 if (!claim.identity || config.local || demoEffectsEnabled()) return [];
 const writes = await recordOwnerMailbox(new AuthStore(db), session, claim.email);
 return writes.map(([sql,args]) => db.prepare(sql).bind(...args));
}
