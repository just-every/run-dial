import type { AgentDoorOptions } from './types.ts'

/** The longest Business bearer the door admits, advertised as `bearer_max_lifetime_seconds`. A door that advertises nothing gets five minutes. */
export const BEARER_MAX_LIFETIME_SECONDS = 86400
/** A bearer longer than this outlasts a signed policy, so the door itself ends it when a newer policy is adopted. */
export const SHORT_BEARER_SECONDS = 900
/** How far ahead of the door's clock a bearer's issue time may be. */
export const IAT_SKEW_SECONDS = 30

/**
 * True when a long bearer may have been issued before the policy now in force was adopted. The two clocks can differ by the
 * skew an issue time is allowed, so a bearer issued within it is refused too and the issuer mints a new one.
 * The first `policy.adopted` event of a sequence is written in the transaction that installs it; a renewal of the same sequence
 * adds a later event and ends nothing. An app that prunes its events is held to the renewal it has.
 */
export async function issuedBeforePolicy({ db, origin }: AgentDoorOptions, seq: number | null, issuedAt: number): Promise<boolean> {
  const row = await db.prepare(`SELECT coalesce(
      (SELECT unixepoch(json_extract(event,'$.at')) FROM agent_door_events WHERE uri=? ORDER BY sequence LIMIT 1),
      (SELECT json_extract(envelope,'$.iat') FROM agent_door_state WHERE id=1)) AS adopted`)
    .bind(`${origin}/agents/policy/${seq}`).first<{ adopted: number | null }>()
  return typeof row?.adopted !== 'number' || issuedAt <= row.adopted + IAT_SKEW_SECONDS
}
