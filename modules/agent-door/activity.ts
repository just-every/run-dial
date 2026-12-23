import type { Runtime } from './types.ts'

/** The newest calls the page looks through, so that one page view never scans the whole audit. */
const recent = 'SELECT * FROM agent_door_audit ORDER BY sequence DESC LIMIT 2000'
// A read nobody was asked about. One that waited for a person is work.
const reading = `(json_extract(a.row,'$.tool')='resources/read' OR json_extract(a.row,'$.tool') IN (SELECT value FROM json_each(?1)))
  AND json_extract(a.row,'$.approval') IS NULL`

export interface Work { row: string; state: string | null; expires: string; code: string | null; item: string | null }
export interface Reading { row: string; count: number }

/** The agents' latest work, and their own reading apart from it with one entry for each kind of read, agent and outcome. */
export async function recentActivity(rt: Runtime): Promise<{ work: Work[]; reading: Reading[] }> {
  const { db } = rt.options, reads = JSON.stringify(rt.tools.filter(tool => tool.readOnly).map(tool => tool.name))
  const [work, read] = await Promise.all([
    // The audit keeps no names. They come from the records that erasure clears, and go with them.
    db.prepare(`SELECT a.row,p.state,json_extract(p.saved,'$.expires_at') AS expires,json_extract(p.result,'$.code') AS code,
        coalesce(json_extract(v.saved,'$.summary.target.name'),json_extract(p.saved,'$.summary.target.name'),
          json_extract(p.result,'$.resources[0].name'),json_extract(c.outcome,'$.resources[0].name')) AS item
      FROM (${recent}) a LEFT JOIN agent_door_approvals p ON p.id=json_extract(a.row,'$.approval.id')
        LEFT JOIN agent_door_reviews v ON v.id=json_extract(a.row,'$.review.id')
        LEFT JOIN agent_door_calls c ON c.agent=a.agent AND c.key=json_extract(a.row,'$.idempotency_key')
          AND c.decision_id=coalesce(json_extract(a.row,'$.replay_of'),a.id)
      WHERE NOT (${reading}) ORDER BY a.sequence DESC LIMIT 20`).bind(reads).all<Work>(),
    // SQLite takes the other columns from the row that holds max(sequence).
    db.prepare(`SELECT a.row,count(*) AS count,max(a.sequence) AS latest FROM (${recent}) a WHERE ${reading}
      GROUP BY a.agent,json_extract(a.row,'$.tool'),json_extract(a.row,'$.code'),json_extract(a.row,'$.outcome') ORDER BY latest DESC LIMIT 20`).bind(reads).all<Reading>(),
  ])
  return { work: work.results, reading: read.results }
}
