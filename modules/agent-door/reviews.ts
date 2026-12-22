import { retire } from './retired-refs.ts'
import type { Evidence, SqlGuard } from './audit.ts'
import type { ClassAndFacts, Principal, Runtime, Person, ToolContext, ApprovalDisplaySummary } from './types.ts'
import { undoContext, type Effect } from './execution.ts'
import { error, json, ToolRefusal } from './errors.ts'
import { matchingRefs, businessRole } from './people.ts'
import { queueResponse, queueWindow } from './queue.ts'
import { appendEvents } from './events.ts'

interface SavedReview { decision_id: string; tool: string; classes: ClassAndFacts[]; principal: Principal; reviewers: string[]; undo?: unknown; door: ToolContext['door']; summary?: ApprovalDisplaySummary }
interface ReviewRecord { id: string; state: string; saved: string; marked_by: string | null; marked_at: string | null; version: number }

export interface ReviewSnapshot {
  readonly id: string
  readonly decision_id: string
  readonly version: number
  readonly marked_by: string
}

const reviewed = `r.id=? AND json_extract(r.saved,'$.decision_id')=? AND r.state='reviewed'
  AND json_type(r.saved,'$.tombstone') IS NULL AND length(trim(r.marked_by))>0`

/** Use the seed's trusted review and originating decision IDs before an external read. */
export function reviewedSnapshot(db: D1Database, id: string, decisionId: string) {
  return db.prepare(`SELECT id,json_extract(saved,'$.decision_id') AS decision_id,version,marked_by
    FROM agent_door_reviews AS r WHERE ${reviewed}`).bind(id, decisionId).first<ReviewSnapshot>()
}

/** Embed this predicate and its bindings in the native write alongside native authority checks. */
export function reviewGuard(snapshot: ReviewSnapshot): SqlGuard {
  const { id, decision_id, version, marked_by } = snapshot
  if (![id, decision_id, marked_by].every(value => typeof value === 'string' && value.trim()) ||
      !Number.isSafeInteger(version) || version < 0) throw new TypeError('Invalid review snapshot')
  return {
    sql: `EXISTS(SELECT 1 FROM agent_door_reviews AS r WHERE ${reviewed} AND r.version=? AND r.marked_by=?)`,
    bindings: [id, decision_id, version, marked_by],
  }
}

export async function openReview(rt: Runtime, tool: string, principal: Principal, decision_id: string, evidence: Evidence, undo: unknown, door: ToolContext['door'], summary?: ApprovalDisplaySummary) {
  const id = crypto.randomUUID()
  const saved: SavedReview = { decision_id, tool, classes: evidence.classes, principal, reviewers: evidence.document.reviewers ?? [], undo, door, summary }
  const stored = await retire(rt.options.db, saved)
  await rt.options.db.prepare(`INSERT INTO agent_door_reviews(id,state,saved) SELECT ?,?,${stored.sql} WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id=? AND json_extract(row,'$.tombstone') IS NOT NULL)`).bind(id, 'open', stored.value, decision_id).run()
  return { id }
}
export function reviewView(rt: Runtime, row: ReviewRecord) {
  const saved: SavedReview = JSON.parse(row.saved)
  if ((saved as any).tombstone) return { id: row.id, state: row.state, ...(saved as any) }
  return { id: row.id, decision_id: saved.decision_id, version: row.version, state: row.state, tool: saved.tool, classes: saved.classes, marked_by: row.marked_by, marked_at: row.marked_at,
    summary: saved.summary, undo: { available: saved.undo !== undefined && !!rt.tools.find(tool => tool.name === saved.tool)?.undo && row.state !== 'undone' }, prepared_by: { agent: saved.principal.agent.name, for: saved.principal.person.name } }
}
export function reviewQueue(rt: Runtime, person: Person, after?: number) {
  return queueWindow(rt, person, 'reviews', after, async (viewer, row: ReviewRecord) => {
    const saved: SavedReview = JSON.parse(row.saved)
    const visible = (saved as any).tombstone ? !!businessRole(rt.options.people, person)
      : (await matchingRefs(viewer, person, saved.principal.person.id, saved.reviewers)).length > 0
    return visible ? reviewView(rt, row) : null
  })
}
export async function reviewDoor(rt: Runtime, request: Request, person: Person, id?: string, action?: string) {
  if (!id) return queueResponse(request, 'reviews', after => reviewQueue(rt, person, after))
  const row = await rt.options.db.prepare('SELECT * FROM agent_door_reviews WHERE id=?').bind(id).first<ReviewRecord>()
  if (!row) return error('not_found', 404)
  const saved: SavedReview = JSON.parse(row.saved)
  if ((saved as any).tombstone) return error('subject_erased', 409)
  if (!(await matchingRefs(rt, person, saved.principal.person.id, saved.reviewers)).length) return error('forbidden', 403)
  if (request.method !== 'POST' || !['reviewed', 'flag', 'undo'].includes(action ?? '')) return error('method_not_allowed', 405)
  if (row.state === 'undoing') return error('review_conflict', 409)
  if (row.state === 'undone') return action === 'undo' ? json({ review: reviewView(rt, row) }) : error('review_closed', 409)
  if (!Number.isSafeInteger(row.version) || row.version < 0 || row.version === Number.MAX_SAFE_INTEGER) return error('review_conflict', 409)
  // Compare the saved reviewer references too. Retirement can replace them
  // after authorization without changing the state or the mark version.
  let guard: SqlGuard = {
    sql: 'id=? AND state=? AND version=? AND marked_by IS ? AND saved=?',
    bindings: [id, row.state, row.version, row.marked_by, row.saved],
  }
  const db = rt.options.db
  const effects: Effect[] = []
  if (action === 'undo') {
    const tool = rt.tools.find(tool => tool.name === saved.tool)
    if (!tool?.undo || saved.undo === undefined) return error('undo_unavailable', 409)
    // Undo is a person's act with that person's current authority.
    const current = await rt.options.people.person(person.id)
    if (!current?.active || current.id !== person.id) return error('forbidden', 403)
    const changed = await db.prepare(`UPDATE agent_door_reviews SET state='undoing' WHERE ${guard.sql}`).bind(...guard.bindings).run()
    if (!changed.meta.changes) return error('review_conflict', 409)
    // Release or finish only this claim, never a tombstone.
    guard = {
      sql: `id=? AND state='undoing' AND version=? AND json_extract(saved,'$.decision_id')=?
        AND json_type(saved,'$.tombstone') IS NULL`,
      bindings: [id, row.version, saved.decision_id],
    }
    try { const ctx = undoContext(rt, current, saved.door, effects); await tool.undo(saved.undo, ctx) }
    catch (cause) {
      await db.prepare(`UPDATE agent_door_reviews SET state=? WHERE ${guard.sql}`).bind(row.state, ...guard.bindings).run()
      if (cause instanceof ToolRefusal) return error(cause.code, 409, cause.details)
      throw cause
    }
  }
  const state = action === 'flag' ? 'flagged' : action === 'undo' ? 'undone' : 'reviewed'
  const mark = db.prepare(`UPDATE agent_door_reviews SET state=?,marked_by=?,marked_at=?,version=version+1
    WHERE ${guard.sql} RETURNING *`).bind(state, person.id, new Date(rt.now()).toISOString(), ...guard.bindings)
  if (action === 'flag') effects.push({ type: 'review.flagged', uri: `${rt.options.origin}/agents/reviews/${id}`, data: { classes: saved.classes, decision_id: saved.decision_id } })
  const marked = await appendEvents<ReviewRecord>(rt, effects.map(effect => ({ ...effect, actor: { kind: 'person', person: { id: person.id, name: person.name } } })), saved.decision_id, mark)
  return marked ? json({ review: reviewView(rt, marked) }) : error('review_conflict', 409)
}
