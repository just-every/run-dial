import { answerPull, describes } from './business-pull.ts'
import { businessRunning } from './business-state.ts'
import { kindLine } from './business-today.ts'
import { error, json } from './errors.ts'
import { appendEvents } from './events.ts'
import { policyState } from './policy-store.ts'
import { answersSends, inForce, kindTool, kindWords, offersStanding, ownerId, takeBack, type StandingRow } from './standing.ts'
import type { Person, Runtime } from './types.ts'

export const STANDING_READ_PATH = '/api/rer/standing-approvals-read'
/** The lasting yeses the owner of the Business gave here, for their Today. They take them back on this tool's own page. */
export async function relayStanding(rt: Runtime, request: Request): Promise<Response> {
  if (!offersStanding(rt)) return error('not_found', 404)
  return answerPull(rt, request, { type: 'rer-standing-approvals-read+jwt', name: 'standing', claims: ['business', 'owner'], async answer({ business, owner }) {
    const state = await policyState(rt), person = await rt.options.people.sponsor({ sub: owner })
    if (state.business !== business || !person?.active || await ownerId(rt, person) !== owner) return null
    // Where a policy rule names customer sends, that rule lets them run and taking a yes back would change nothing.
    const rows = state.document && answersSends(state.document, { seed: rt.options.seed }) ? [] : (await rt.options.db.prepare(`SELECT * FROM agent_door_standing_approvals
      WHERE business=? AND installation=? AND owner=? AND native_owner=? AND revoked_at IS NULL ORDER BY surface LIMIT 100`)
      .bind(business, rt.options.trust!.installationId, owner, person.id).all<StandingRow>()).results.filter(row => kindTool(rt, row.surface))
    return { business, installation: rt.options.trust!.installationId, owner, native_owner: person.id, observed_at: new Date(rt.now()).toISOString(),
      business_stopped: state.paused || !await businessRunning(rt.options.people), local_stopped: state.localPaused,
      standing: await Promise.all(rows.map(async row => ({ id: row.id, surface: row.surface, granted_at: row.granted_at, granted_by_approval: row.granted_by_approval,
        in_force: await inForce(rt, row, state), ...(describes(request) ? { words: kindLine(kindWords(rt, row.surface)!), classes: JSON.parse(row.classes) } : {}) }))) }
  } })
}

const load = (rt: Runtime, id: string) => rt.options.db.prepare('SELECT * FROM agent_door_standing_approvals WHERE id=?').bind(id).first<StandingRow>()

/** The owner's own lasting yeses: list, read and take back. Nobody else can see or end them. */
export async function standingDoor(rt: Runtime, request: Request, person: Person, id?: string, action?: string): Promise<Response> {
  if (!offersStanding(rt)) return error('not_found', 404)
  if (!id) {
    if (request.method !== 'GET') return error('method_not_allowed', 405)
    // What still stands comes first, so a long history cannot hide it.
    const rows = (await rt.options.db.prepare('SELECT * FROM agent_door_standing_approvals WHERE native_owner=? ORDER BY revoked_at IS NOT NULL,granted_at DESC LIMIT 50')
      .bind(person.id).all<StandingRow>()).results
    return json({ standing: await Promise.all(rows.map(row => standingView(rt, row))) })
  }
  const row = await load(rt, id)
  if (!row || row.native_owner !== person.id) return error('not_found', 404)
  if (request.method === 'GET' && !action) return json({ standing: await standingView(rt, row) })
  if (request.method !== 'POST' || action !== 'take-back') return error('method_not_allowed', 405)
  if (row.revoked_at === null) {
    if (!await takeBack(rt, id, person)) return error('standing_conflict', 409)
    await appendEvents(rt, [{ type: 'approval.standing.revoked', uri: `${rt.options.origin}/agents/standing/${id}`,
      actor: { kind: 'person', person: { id: person.id, name: person.name } }, data: { standing_approval: id, surface: row.surface } }])
  }
  return json({ standing: await standingView(rt, (await load(rt, id))!) })
}

export async function standingView(rt: Runtime, row: StandingRow) {
  return { id: row.id, surface: row.surface, tool: kindTool(rt, row.surface)?.name ?? null, words: kindWords(rt, row.surface),
    granted_at: row.granted_at, granted_by_approval: row.granted_by_approval, revoked_at: row.revoked_at, in_force: await inForce(rt, row, await policyState(rt)) }
}
