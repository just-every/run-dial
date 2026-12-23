import { REPLAY_WINDOW_MS } from './erasure.ts'
import { retire } from './retired-refs.ts'
import type { ApprovalDisplaySummary } from './types.ts'

/** What a held call was asked to do is private and can be a whole customer file. The record keeps it only while
 * the call can still run. After that it keeps who, when, which tool, the hashes, the outcome and a summary
 * without personal details. A repeated call is matched by `digest` and answered from its saved result. */
type Store = { options: { db: D1Database }; now(): number }

/** D1 stores at most 2,000,000 bytes in one row. The rest is room for the record around the arguments. */
export const HELD_ARGUMENT_BYTES = 1_800_000
export const argumentBytes = (args: unknown) => new TextEncoder().encode(JSON.stringify(args)).byteLength

const EMAIL = /[^\s@<>"']+@[^\s@<>"']+/, PHONE = /\d(?:[\s().-]*\d){8,}/
// Dates, UUIDs and hashes hold long runs of digits too.
const NUMBERED = /\d{4}-\d{2}-\d{2}|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b[0-9a-f]{32,}\b/gi
// Long text is content, not a label.
const plain = (text: string) => text.length <= 200 && !EMAIL.test(text) && !PHONE.test(text.replace(NUMBERED, ' '))

/** The summary a decided record keeps. `withheld` names the parts that were removed. */
export function keptSummary(summary: ApprovalDisplaySummary): ApprovalDisplaySummary {
  const kept: Record<string, unknown> = {}, withheld: string[] = []
  // Dial: text about a person whom only their address named could not be found again to erase it.
  const unlinked = 'target' in summary && summary.target?.email !== undefined && summary.target.id === undefined
  for (const [key, value] of Object.entries(summary)) {
    if (key === 'target') {
      const { id, ...named } = value as { id?: string; name?: string; email?: string }
      if (id !== undefined && plain(id)) kept.target = { id }
      else if (id !== undefined) withheld.push('target.id')
      withheld.push(...Object.keys(named).map(name => 'target.' + name))
    } else if (key === 'items') {
      const items = unlinked ? [] : (value as string[]).filter(plain)
      if (items.length) kept.items = items
      if (items.length < (value as string[]).length) withheld.push(key)
    } else if (['arguments', 'recipients', 'text'].includes(key) || typeof value === 'string' && !plain(value)) withheld.push(key)
    else kept[key] = value
  }
  return { ...kept, ...(withheld.length ? { withheld } : {}) } as ApprovalDisplaySummary
}

/** The same record in memory, for a hash that must match the stored row. */
export const withoutPayload = <T extends { args?: unknown; summary: ApprovalDisplaySummary }>({ args: _args, ...saved }: T) =>
  ({ ...saved, summary: keptSummary(saved.summary) })

/** SQL for the `saved` column of a row that can no longer run. Bind value where the SQL is used. */
export async function payloadDropped(db: D1Database, summary: ApprovalDisplaySummary) {
  const { sql, value } = await retire(db, keptSummary(summary))
  return { sql: `json_set(json_remove(saved,'$.args'),'$.summary',json(${sql}))`, value }
}

// A read made before this rule compares its whole saved record until its deadline.
const finished = `json_type(saved,'$.args') IS NOT NULL AND (state IN ('rejected','refused','expired','uncertain')
  OR state='executed' AND json_type(saved,'$.key')='text' OR json_extract(saved,'$.expires_at')<=?)`

/** Drop the payload of every call that was refused, expired or withdrawn without a decision here, and of rows
 * decided by an older door. Runs when a call is held or decided, and from the scheduled cleanup. */
export async function dropFinishedPayloads(rt: Store) {
  const { db } = rt.options, now = new Date(rt.now()).toISOString()
  const rows = (await db.prepare(`SELECT id,json_extract(saved,'$.summary') AS summary FROM agent_door_approvals WHERE ${finished} LIMIT 100`)
    .bind(now).all<{ id: string; summary: string }>()).results
  if (rows.length) await db.batch(await Promise.all(rows.map(async row => {
    const dropped = await payloadDropped(db, JSON.parse(row.summary))
    return db.prepare(`UPDATE agent_door_approvals SET saved=${dropped.sql} WHERE id=? AND ${finished}`).bind(dropped.value, row.id, now)
  })))
}

/** Statements that remove one person from held calls and saved answers. Add them to the transaction in which the
 * app erases that person. `values` are what identifies them as stored: ids, email addresses, phone numbers.
 * A waiting call that names them is closed and never runs. A repeated call answers `subject_erased`. */
export function heldCallErasure(db: D1Database, values: readonly string[], now = Date.now()): D1PreparedStatement[] {
  // Short text would select other people's calls.
  if (!values.length || values.some(value => typeof value !== 'string' || value.trim().length < 5)) throw new TypeError('Identify the person by values of at least 5 characters')
  // Compare inside JSON text, where a quote or line break is escaped.
  const people = JSON.stringify(values.map(value => JSON.stringify(value.trim()).slice(1, -1)))
  const refusal = JSON.stringify({ outcome: 'refused', decision: null, code: 'subject_erased' })
  const names = (column: string) => `EXISTS(SELECT 1 FROM json_each(?1) person WHERE instr(lower(${column}),lower(person.value))>0)`
  // The sponsor and approvers in `saved` are the record of the decision, so only what the call carried and what a
  // person wrote when declining it are searched.
  const carried = `(${names("json_extract(saved,'$.args')")} OR ${names("json_extract(saved,'$.summary')")} OR ${names("json_extract(saved,'$.declined.reason')")} OR ${names('result')})`
  return [
    db.prepare(`UPDATE agent_door_calls SET state='refused',outcome=?2,expires_at=coalesce(expires_at,?3) WHERE ${names('outcome')}
      OR decision_id IN (SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals WHERE state<>'executing' AND ${carried})`)
      .bind(people, refusal, now + REPLAY_WINDOW_MS),
    db.prepare(`UPDATE agent_door_approvals SET state=CASE state WHEN 'pending' THEN 'refused' ELSE state END,version=version+1,
      saved=json_set(json_remove(saved,'$.args','$.digest','$.declined.reason','$.standing.fingerprint'),'$.summary',json('{"withheld":["erased"]}'),'$.summary_sha256',''),
      result=CASE WHEN json_extract(result,'$.execution_id') IS NULL THEN ?2 ELSE json_set(?2,'$.execution_id',json_extract(result,'$.execution_id')) END
      WHERE state<>'executing' AND ${carried}`).bind(people, refusal),
  ]
}
