import { retire } from './retired-refs.ts'
import { restrictDecision } from './company-policy.ts'
import { canonical } from './policy/document.ts'
import { decide, scopeMatches } from './policy/decide.ts'
import type { Rule, PolicyDocument } from './policy/document.ts'
import type { ClassId } from './policy/catalogue.ts'
import type { ClassAndFacts, CompanyPolicyDecision, DecisionMeta, NativeTarget, Principal, Runtime } from './types.ts'
import { preparedBy } from './people.ts'

export interface AuditRow {
  tombstone?: import('./erasure.ts').Tombstone
  role?: string
  authority?: 'none'
  company_policy?: CompanyPolicyDecision
  sequence?: number; id: string; at: string; door: 'mcp' | 'embedded'; agent: Principal['agent']; sponsor: { id: string; name: string }; label: string
  operation_id: string; scopes: string[]; client_id: string | null
  continuation_item_id?: string
  consent: string | null; tool: string; resource: string | NativeTarget | null; decision_id: string | null; classes: ClassAndFacts[]; revision: number | null; rules: Array<{ class: string; rule: string | null; do: string }>
  decision: string; outcome: 'running' | 'done' | 'refused' | 'pending' | 'failed' | 'replayed'; code: string | null
  approval: { id: string; by: string[] } | null; review: { id: string; by: string | null } | null
  idempotency_key: string | null; trace: string | null; ignored_arguments: string[]; replay_of: string | null
  resources?: string[]; resource_count?: number
  classification_refusal?: string
}
export interface Evidence { company_policy?: CompanyPolicyDecision; document: PolicyDocument; usage: Record<string, number>; classes: ClassAndFacts[]; result: string; rules: unknown }
export function newAudit(rt: Runtime, principal: Principal, tool: string, door: AuditRow['door'], trace: unknown): AuditRow {
  const id = crypto.randomUUID()
  return { id, role: principal.person.role, operation_id: principal.operationId ?? id, scopes: [...principal.scopes], client_id: principal.clientId ?? null, at: new Date(rt.now()).toISOString(), door, agent: { ...principal.agent, specialist: principal.agent.specialist ?? null }, sponsor: { id: principal.person.id, name: principal.person.name }, label: preparedBy(principal).label,
    ...(principal.continuationItemId === undefined ? {} : { continuation_item_id: principal.continuationItemId }),
    consent: principal.consent ?? null, tool, resource: null, decision_id: null, classes: [], revision: null, rules: [], decision: 'none', outcome: 'refused', code: null, approval: null, review: null, idempotency_key: null,
    trace: typeof trace === 'string' ? trace.slice(0, 512) : null, ignored_arguments: [], replay_of: null }
}
export function recordDecision(row: AuditRow, decision: DecisionMeta) {
  if (decision.company_policy) row.company_policy = decision.company_policy
  row.revision = decision.revision; row.decision = decision.disposition
  row.classes = decision.classes.map(item => ({ class: item.class as ClassId, facts: item.facts as ClassAndFacts['facts'] }))
  row.rules = decision.classes.map(({ class: cls, rule, do: action }) => ({ class: cls, rule, do: action }))
}
export interface SqlGuard { sql: string; bindings: Array<string | number | null> }
export async function auditInsert(rt: Runtime, row: AuditRow, evidence?: Evidence, guard?: SqlGuard) {
  const [storedRow, storedEvidence] = await Promise.all([retire(rt.options.db, row), evidence ? retire(rt.options.db, evidence) : { sql: '?', value: null }])
  return rt.options.db.prepare(`INSERT INTO agent_door_audit(id,at,agent,classes,row,evidence) SELECT ?,?,?,?,${storedRow.sql},${storedEvidence.sql} WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL)${guard ? ' AND ' + guard.sql : ''}`)
    .bind(row.id, row.at, row.agent.id, JSON.stringify(row.classes.map(item => item.class)), storedRow.value, storedEvidence.value, row.operation_id, row.decision_id, ...guard?.bindings ?? [])
}
export async function audit(rt: Runtime, row: AuditRow, evidence?: Evidence) {
  const [storedRow, storedEvidence] = await Promise.all([retire(rt.options.db, row), evidence ? retire(rt.options.db, evidence) : { sql: '?', value: null }])
  await rt.options.db.prepare(`INSERT INTO agent_door_audit(id,at,agent,classes,row,evidence) SELECT ?,?,?,?,${storedRow.sql},${storedEvidence.sql} WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL) ON CONFLICT(id) DO UPDATE SET classes=excluded.classes,row=excluded.row,evidence=excluded.evidence WHERE json_extract(agent_door_audit.row,'$.tombstone') IS NULL`)
    .bind(row.id, row.at, row.agent.id, JSON.stringify(row.classes.map(item => item.class)), storedRow.value, storedEvidence.value, row.operation_id, row.decision_id).run()
}
export function outcomeRow(row: AuditRow, result: import('./types.ts').CallResult) {
  if (result.decision) recordDecision(row, result.decision)
  if (row.outcome !== 'replayed' && row.outcome !== 'failed') row.outcome = result.code === 'output_invalid' || result.code === 'execution_failed' ? 'failed' : result.outcome
  if (row.outcome === 'done' && result.resources) {
    row.resources = result.resources.map(link => link.uri).filter(uri => typeof uri === 'string')
    row.resource_count = row.resources.length
  }
  row.code = result.code ?? null
  row.approval = result.approval ? { id: result.approval.id, by: (result.receipt?.approved_by as string[]) ?? [] } : null
  row.review = result.review ? { id: result.review.id, by: null } : null
}
export async function recoverAudit(rt: Runtime, id: string, result: import('./types.ts').CallResult) {
  const record = await rt.options.db.prepare('SELECT row,evidence FROM agent_door_audit WHERE id=?').bind(id).first<{ row: string; evidence: string | null }>()
  if (!record) throw new Error('audit_missing')
  const row: AuditRow = JSON.parse(record.row)
  if (row.outcome !== 'running') return
  outcomeRow(row, result)
  await audit(rt, row, record.evidence ? JSON.parse(record.evidence) : undefined)
}
/** A call can change a capped rule's daily total even when another rule wins. */
export function countsTowardDailyLimit(rt: Runtime, document: PolicyDocument, principal: Principal, classes: ClassAndFacts[]) {
  const call = { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id }
  return document.rules.some(rule => rule.max_per_day !== undefined && classes.some(item =>
    (rule.class === '*' || rule.class === item.class) && scopeMatches(rule, call, item.facts)
    && (typeof rule.max_per_day !== 'object' || item.facts.currency === rule.max_per_day.currency)))
}

/** Audit records the day's usage for every rule and declared class, even when the
 * current decision needs no daily cap. Return sums from D1, independent of the
 * number of reservations made today. Scope is matched against each counted call. */
export async function usage(rt: Runtime, document: PolicyDocument, _principal: Principal) {
  const day = Math.floor(rt.now() / 86400000) * 86400000
  const classes = new Set([...rt.tools.flatMap(tool => tool.classes), ...rt.options.resources?.flatMap(resource => resource.classes) ?? []])
  const sums: Record<string, number> = {}
  for (const rule of document.rules) for (const cls of classes) sums[`${rule.id}:${cls}`] = 0
  if (!classes.size || !document.rules.length) return sums
  const totals = await rt.options.db.prepare(`WITH rules AS MATERIALIZED (
      SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.seed') AS seed,
        json_extract(value,'$.specialist') AS specialist, json_extract(value,'$.agent') AS agent,
        json_extract(value,'$.counterparty') AS counterparty, json_extract(value,'$.direction') AS direction,
        json_extract(value,'$.max_per_day.currency') AS currency FROM json_each(?)
    )
    SELECT r.id, json_extract(item.value,'$.class') AS cls, total(json_extract(item.value,'$.facts.measure')) AS amount
    FROM agent_door_usage u CROSS JOIN json_each(u.classes) item JOIN rules r
    ON (r.seed IS NULL OR r.seed=u.seed) AND (r.specialist IS NULL OR r.specialist=u.specialist)
      AND (r.agent IS NULL OR r.agent=u.agent)
      AND (r.counterparty IS NULL OR r.counterparty=json_extract(item.value,'$.facts.counterparty'))
      AND (r.direction IS NULL OR r.direction=json_extract(item.value,'$.facts.direction'))
      AND (r.currency IS NULL OR r.currency=json_extract(item.value,'$.facts.currency'))
    WHERE u.at>=? AND u.at<? GROUP BY r.id,cls`)
    .bind(JSON.stringify(document.rules), day, day + 86400000).all<{ id: string; cls: ClassId; amount: number }>()
  for (const {id, cls, amount} of totals.results) if (classes.has(cls)) sums[`${id}:${cls}`] = amount
  return sums
}
export const usageToday = (sums: Record<string, number>) => (rule: Rule, cls: ClassId) => sums[`${rule.id}:${cls}`] ?? 0
export async function auditPage(rt: Runtime, url: URL) {
  const rows = (await rt.options.db.prepare('SELECT sequence,row,evidence FROM agent_door_audit WHERE sequence>? ORDER BY sequence LIMIT 200').bind(Number(url.searchParams.get('after')) || 0).all<{ sequence: number; row: string; evidence: string | null }>()).results
  let differs = 0
  const visible = []
  for (const record of rows) {
    const row: AuditRow = { ...JSON.parse(record.row), sequence: record.sequence }
    if (url.searchParams.get('agent') && row.agent.id !== url.searchParams.get('agent')) continue
    if (url.searchParams.get('class') && !row.classes.some(item => item.class === url.searchParams.get('class'))) continue
    if (record.evidence) {
      const evidence: Evidence = JSON.parse(record.evidence)
      const result = decide({ document: evidence.document, revision: row.revision, call: { seed: rt.options.seed, specialist: row.agent.specialist ?? null, agent: row.agent.id, classes: evidence.classes }, usageToday: usageToday(evidence.usage) })
      const effective = restrictDecision(result, evidence.company_policy)
      if (canonical(row.company_policy ?? null) !== canonical(evidence.company_policy ?? null) || effective.result !== row.decision || effective.result !== evidence.result || JSON.stringify(result.classes) !== JSON.stringify(evidence.rules) || JSON.stringify(result.classes) !== JSON.stringify(row.rules)) differs++
    }
    if (row.approval) {
      const item = await rt.options.db.prepare('SELECT approvals FROM agent_door_approvals WHERE id=?').bind(row.approval.id).first<{ approvals: string }>()
      row.approval.by = item ? [...new Set((JSON.parse(item.approvals) as Array<{ person: string }>).map(item => item.person))] : []
    }
    if (row.review) row.review.by = (await rt.options.db.prepare('SELECT marked_by FROM agent_door_reviews WHERE id=?').bind(row.review.id).first<{ marked_by: string | null }>())?.marked_by ?? null
    visible.push(row)
  }
  return { rows: visible, cursor: rows.length ? String(rows.at(-1)!.sequence) : url.searchParams.get('after') ?? null, differs_from_policy: differs }
}
