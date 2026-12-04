import { retire } from './retired-refs.ts'
import type { Evidence } from './audit.ts'
import type { ClassAndFacts, Principal, Runtime, Person, ToolContext, ApprovalDisplaySummary } from './types.ts'
import { undoContext, type Effect } from './execution.ts'
import { error, json, ToolRefusal } from './errors.ts'
import { matchingRefs, businessRole } from './people.ts'
import { appendEvents } from './events.ts'

interface SavedReview { decision_id: string; tool: string; classes: ClassAndFacts[]; principal: Principal; reviewers: string[]; undo?: unknown; door: ToolContext['door']; summary?: ApprovalDisplaySummary }
interface ReviewRecord { id: string; state: string; saved: string; marked_by: string | null; marked_at: string | null }
const REVIEW_PAGE_SIZE = 200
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
  return { id: row.id, decision_id: saved.decision_id, state: row.state, tool: saved.tool, classes: saved.classes, marked_by: row.marked_by, marked_at: row.marked_at,
    summary: saved.summary, undo: { available: saved.undo !== undefined && !!rt.tools.find(tool => tool.name === saved.tool)?.undo && row.state !== 'undone' }, prepared_by: { agent: saved.principal.agent.name, for: saved.principal.person.name } }
}
export function reviewCursor(request: Request): number | null | undefined {
  const after = new URL(request.url).searchParams.get('after')
  if (after === null) return null
  if (/^[1-9]\d*$/.test(after) && Number.isSafeInteger(Number(after))) return Number(after)
}
export async function readReviewPage(rt: Runtime, person: Person, after: number | null) {
  const db = rt.options.db
  const page = after === null
    ? db.prepare('SELECT rowid AS position, * FROM agent_door_reviews ORDER BY rowid DESC LIMIT ?').bind(REVIEW_PAGE_SIZE)
    : db.prepare('SELECT rowid AS position, * FROM agent_door_reviews WHERE rowid < ? ORDER BY rowid DESC LIMIT ?').bind(after, REVIEW_PAGE_SIZE)
  const { results: rows } = await page.all<ReviewRecord & { position: number }>()
  const visible = await Promise.all(rows.map(async row => { const saved: SavedReview = JSON.parse(row.saved); return ((saved as any).tombstone ? !!businessRole(rt.options.people, person) : (await matchingRefs(rt, person, saved.principal.person.id, saved.reviewers)).length) ? reviewView(rt, row) : null }))
  // Advance past the rows inspected even when their contents are all private.
  return { reviews: visible.filter(row => row !== null), next: rows.length === REVIEW_PAGE_SIZE ? rows.at(-1)!.position : null }
}
export async function reviewDoor(rt: Runtime, request: Request, person: Person, id?: string, action?: string) {
  if (!id) {
    if (request.method !== 'GET') return error('method_not_allowed', 405)
    const after = reviewCursor(request)
    if (after === undefined) return error('invalid_arguments')
    const { reviews, next } = await readReviewPage(rt, person, after)
    return json({ reviews }, 200, next === null ? {} : { Link: `</agents/api/reviews?after=${next}>; rel="next"` })
  }
  const row = await rt.options.db.prepare('SELECT * FROM agent_door_reviews WHERE id=?').bind(id).first<ReviewRecord>()
  if (!row) return error('not_found', 404)
  const saved: SavedReview = JSON.parse(row.saved)
  if ((saved as any).tombstone) return error('subject_erased', 409)
  if (!(await matchingRefs(rt, person, saved.principal.person.id, saved.reviewers)).length) return error('forbidden', 403)
  if (request.method !== 'POST' || !['reviewed', 'flag', 'undo'].includes(action ?? '')) return error('method_not_allowed', 405)
  if (row.state === 'undoing') return error('review_conflict', 409)
  if (row.state === 'undone') return action === 'undo' ? json({ review: reviewView(rt, row) }) : error('review_closed', 409)
  const effects: Effect[] = []
  if (action === 'undo') {
    const tool = rt.tools.find(tool => tool.name === saved.tool)
    if (!tool?.undo || saved.undo === undefined) return error('undo_unavailable', 409)
    // Undo is a person's act with that person's current authority.
    const current = await rt.options.people.person(person.id)
    if (!current?.active || current.id !== person.id) return error('forbidden', 403)
    const changed = await rt.options.db.prepare("UPDATE agent_door_reviews SET state='undoing' WHERE id=? AND state=?").bind(id, row.state).run()
    if (!changed.meta.changes) return error('review_conflict', 409)
    try { const ctx = undoContext(rt, current, saved.door, effects); await tool.undo(saved.undo, ctx) }
    catch (cause) { await rt.options.db.prepare('UPDATE agent_door_reviews SET state=? WHERE id=?').bind(row.state, id).run(); if (cause instanceof ToolRefusal) return error(cause.code, 409, cause.details); throw cause }
  }
  if (action !== 'undo') {
    const marked = await rt.options.db.prepare('UPDATE agent_door_reviews SET state=? WHERE id=? AND state=?').bind(action === 'flag' ? 'flagged' : 'reviewed', id, row.state).run()
    if (!marked.meta.changes) return error('review_conflict', 409)
  }
  row.state = action === 'flag' ? 'flagged' : action === 'undo' ? 'undone' : 'reviewed'
  row.marked_by = person.id; row.marked_at = new Date(rt.now()).toISOString()
  await rt.options.db.prepare("UPDATE agent_door_reviews SET state=?,marked_by=?,marked_at=? WHERE id=? AND json_extract(saved,'$.tombstone') IS NULL").bind(row.state, person.id, row.marked_at, id).run()
  if (action === 'flag') effects.push({ type: 'review.flagged', uri: `${rt.options.origin}/agents/reviews/${id}`, data: { classes: saved.classes, decision_id: saved.decision_id } })
  await appendEvents(rt, effects.map(effect => ({ ...effect, actor: { kind: 'person', person: { id: person.id, name: person.name } } })), saved.decision_id)
  return json({ review: reviewView(rt, row) })
}
