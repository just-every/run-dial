import { pendingRetirement } from './retired-refs.ts'
import { retirementNotice } from './page-words.ts'
import type { AuditRow } from './audit.ts'
import { approvalDoor, approvalQueue, approvalState, DECLINE_REASON_LENGTH, type approvalView } from './approvals.ts'
import { businessRole, matchingRefs } from './people.ts'
import { policyState, publicState, unanswered, declaredClasses, setupUrl } from './policy-store.ts'
import { CATALOGUE, type ClassId } from './policy/catalogue.ts'
import { SCHEMA } from './policy/document.ts'
import { queueCursor, type Queue } from './queue.ts'
import { reviewQueue, type reviewView } from './reviews.ts'
import type { ApprovalDisplaySummary, ClassAndFacts, Person, PolicyState, Runtime } from './types.ts'
import { pageScript, pageStyle } from './page-style.ts'
import { installerGrants } from './installer-grants.ts'
import { actionName, activityOutcome, amountText, answers, approvalScope, approvalStatus, approverNames, classHelp, className, decisionName, factsSentence, isIdentifier, measureText, moneyDisplay, policyAnswer, standingOver, standingScope, withoutIds, words, wordsAndLabels, type MoneyDisplay } from './page-words.ts'
import { recentActivity, type Reading, type Work } from './activity.ts'
import { alongside, overtaken } from './waiting.ts'
import { kindTool, offersStanding, type yesEffect } from './standing.ts'
import { standingDoor, type standingView } from './standing-wire.ts'

type Approval = ReturnType<typeof approvalView> & Partial<Awaited<ReturnType<typeof yesEffect>>>
type Standing = Awaited<ReturnType<typeof standingView>>
type Review = ReturnType<typeof reviewView>
interface Count { class: string; decision: string; count: number }
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const pretty = (value: unknown) => escape(JSON.stringify(value, null, 2))
const segment = (value: string) => escape(encodeURIComponent(value))
const attribution = (item: Approval | Review) => {
  const by = item.prepared_by
  return typeof by.agent === 'string' ? `${by.agent} for ${by.for}` : `${by.agent.name} for ${typeof by.for === 'string' ? by.for : by.for.name}`
}
// The server writes UTC; the page script rewrites every <time> and the zone line in the viewer's own zone.
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const time = (value: string | number) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : `<time datetime="${date.toISOString()}">${escape(utc.format(date))}</time>`
}
const zone = '<p class="meta" data-time-zone>Times are UTC.</p>'
const action = (url: string, label: string, attributes = '', fields = '') => `<form action="${escape(url)}" method="post" data-json-action>${fields}<button type="submit" ${attributes}>${escape(label)}</button></form>`
const empty = (text: string) => `<p class="muted">${escape(text)}</p>`
const uriOf = (summary: ApprovalDisplaySummary | undefined) => summary && 'uri' in summary ? summary.uri : undefined
const list = (items: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items)

/** Arguments as a field table: words for keys, ids small, never JSON. */
function fieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'None'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.some(item => item !== null && typeof item === 'object') ? `<ul>${value.map(item => `<li>${fieldValue(item)}</li>`).join('')}</ul>` : escape(value.map(item => typeof item === 'boolean' ? item ? 'Yes' : 'No' : String(item)).join(', ')) || 'None'
  if (typeof value === 'object') return fields(value as Record<string, unknown>)
  return escape(value)
}
function fields(record: Record<string, unknown>): string {
  const entries = Object.entries(record)
  return entries.length ? `<dl class="fields">${entries.map(([key, value]) => `<div${isIdentifier(key) ? ' class="id"' : ''}><dt>${escape(words(key))}</dt><dd>${fieldValue(value)}</dd></div>`).join('')}</dl>` : '<p>None</p>'
}

function actionSummary(summary: ApprovalDisplaySummary | undefined, display?: MoneyDisplay): string {
  if (!summary) return '<p data-approval-summary class="muted">No details were recorded.</p>'
  const native = summary.nativeTarget
  const record = (id?: string) => native && native.id !== id ? `<p class="id">${escape(words(native.kind))} ${escape(native.id)}</p>` : ''
  if ('arguments' in summary) return `<div data-approval-summary>${fields(summary.arguments)}${record()}</div>`
  if ('uri' in summary) return `<div data-approval-summary><p class="id">${escape(summary.uri)}</p>${record()}</div>`
  const { target } = summary, { texts, labels } = wordsAndLabels(summary)
  const lines = texts.map(text => `<div class="words" data-approval-words>${escape(text)}</div>`)
  if (target?.name || target?.email) lines.push(`<p class="target">${escape(target.name ?? target.email)}${target.name && target.email ? ` <span class="meta">${escape(target.email)}</span>` : ''}</p>`)
  const recipients = summary.recipients?.filter(recipient => recipient !== target?.email) ?? []
  if (recipients.length) lines.push(`<p>To ${escape(list(recipients))}</p>`)
  if (summary.amount) lines.push(`<p>Amount: ${escape(amountText(summary.amount.value, summary.amount.currency, display?.summary))}</p>`)
  if (summary.payee) lines.push(`<p>Payee: ${escape(summary.payee)}</p>`)
  if (summary.role) lines.push(`<p>Role: ${escape(summary.role)}</p>`)
  if (labels.length) lines.push(`<ul class="items">${labels.map(item => `<li>${escape(withoutIds(item))}</li>`).join('')}</ul>`)
  // Words tell a person which request this is. Without them its id does.
  if (target?.id && !texts.length) lines.push(`<p class="id">ID ${escape(target.id)}</p>`)
  if (summary.withheld) lines.push('<p class="muted">Contents and personal details are not kept once a request is closed.</p>')
  return `<div data-approval-summary>${lines.join('')}${texts.length ? '' : record(target?.id)}</div>`
}

/** Everything the summary above left out of a request's labels, for whoever has to look a record up. */
function references(summary: ApprovalDisplaySummary | undefined): string {
  if (!summary || !('target' in summary || 'items' in summary || 'text' in summary)) return ''
  const { texts, labels } = wordsAndLabels(summary), native = summary.nativeTarget
  const ids = [...(texts.length && summary.target?.id ? [`ID ${summary.target.id}`] : []), ...(texts.length && native && native.id !== summary.target?.id ? [`${words(native.kind)} ${native.id}`] : []),
    ...labels.filter(label => withoutIds(label) !== label)]
  return ids.length ? `<div class="id"><dt>Record IDs</dt><dd>${ids.map(escape).join('<br>')}</dd></div>` : ''
}

function shell(rt: Runtime, title: string, content: string, status = 200, current = false): Response {
  const nonce = crypto.randomUUID().replaceAll('-', '')
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · ${escape(rt.options.name)}</title><style nonce="${nonce}">${pageStyle}</style><link rel="stylesheet" href="/rer-theme.css"></head><body><a class="skip" href="#main">Skip to content</a><header><a href="/app">${escape(rt.options.name)}</a><nav aria-label="Main"><a href="/agents"${current ? ' aria-current="page"' : ''}>Agents</a></nav></header><main id="main"><div id="action-status" class="status" role="status" aria-live="polite" tabindex="-1"></div>${content}<noscript>Turn on JavaScript to approve, decline or save.</noscript></main><script nonce="${nonce}">${pageScript}</script></body></html>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` },
  })
}

const choice = (cls: ClassId, current: string) => `<div class="field" data-policy-question="${cls}"><label for="choice-${cls}">${escape(className(cls))}</label><p id="help-${cls}" class="meta">${escape(classHelp(cls))}</p><select id="choice-${cls}" data-policy-class="${cls}" aria-describedby="help-${cls}" aria-errormessage="error-${cls}"><option value="">Choose…</option>${(['autonomous', 'review', 'approval', 'blocked'] as const).map(value => `<option value="${value}"${value === current ? ' selected' : ''}>${answers[value]}</option>`).join('')}</select><p id="error-${cls}" class="field-error" hidden>Choose an answer.</p></div>`
const paidAI = '<fieldset class="field" data-paid-ai aria-describedby="error-paid-ai"><legend>Can agents use paid AI?</legend><label class="choice"><input type="radio" name="paidAI" value="no" checked> No</label><label class="choice"><input type="radio" name="paidAI" value="yes"> Yes</label><p id="error-paid-ai" class="field-error" hidden></p></fieldset>'

function setup(rt: Runtime, state: PolicyState, owner: boolean): string {
  const missing = unanswered(rt, state), current = publicState(rt, state), classes = declaredClasses(rt)
  const quick = owner && !rt.options.trust && state.revision === 0
  let content = '<h2 id="policy-title">Agent policy</h2>'
  if (quick) content += '<p>Your agent uses these defaults. Change any action your company wants to review.</p>'
  else {
    content += `<dl class="fields">${classes.map(cls => `<div${missing.includes(cls) ? ` data-policy-question="${cls}"` : ''}><dt>${escape(className(cls))}</dt><dd>${escape(missing.includes(cls) || !state.document ? 'Not answered' : policyAnswer(state.document, cls))}</dd></div>`).join('')}</dl>`
    if (missing.length) content += '<p>Agents wait on anything not answered.</p>'
  }
  if (current.policy.spend_caps === 'not_enforced') content += '<p class="notice" data-spend-caps="not-enforced">Paid AI spend caps are not enforced by this app. A saved cap does not limit provider charges.</p>'
  if (rt.options.trust) content += `<p>Managed in Business.${state.expires !== null ? ` Valid until ${time(state.expires)}.` : ''}</p><a href="${escape(setupUrl(rt, state))}">Manage policy in Business</a>`
  else if (owner) {
    const draft = state.document ?? { schema: SCHEMA, catalogue: CATALOGUE, rules: [], reviewers: ['role:owner'], spend: { none: true } }
    if (quick) content += `<form action="/agents/api/policy" method="post" data-json-action data-create-policy data-method="PUT" novalidate>${classes.map(cls => choice(cls, state.document?.rules.find(rule => rule.class === cls)?.do ?? 'autonomous')).join('')}${paidAI}<p><button type="submit">Save policy</button></p></form>`
    content += `<details data-policy-editor><summary>Edit policy document</summary><form action="/agents/api/policy" method="post" data-json-action data-method="PUT"><label for="policy-document">Policy document</label><p id="policy-help" class="meta">Each declared class needs an unscoped rule: autonomous, review, approval or blocked. Review rules need reviewers; approval rules need approvers and a wait such as P30D. For paid AI, set spend caps; they are not enforced here. Saving applies the policy at once.</p><textarea id="policy-document" name="document" rows="16" spellcheck="false" aria-describedby="policy-help" required>${pretty(draft)}</textarea><p class="meta">Example rules</p><pre>${pretty([
      { id: 'internal-work', class: 'standard', do: 'review' },
      { id: 'external-approval', class: 'external', do: 'approval', approver: ['role:owner'], wait: 'P30D' },
      { id: 'no-deletion', class: 'destructive', do: 'blocked' },
    ])}</pre><p><button type="submit">Save policy document</button></p></form></details>`
  }
  return `<section aria-labelledby="policy-title">${content}</section>`
}

function queueSection(queue: Queue, rows: string, cursors: Record<Queue, number | undefined>, next?: number) {
  if (!rows && !next && !cursors[queue]) return ''
  const title = queue === 'approvals' ? 'Waiting for approval' : 'To review'
  const link = (label: string, after?: number) => {
    const params = new URLSearchParams()
    for (const [name, value] of Object.entries({ ...cursors, [queue]: after })) {
      if (value !== undefined) params.set(name + 'After', String(value))
    }
    return `<a href="/agents${params.size ? '?' + escape(params.toString()) : ''}#${queue}-title">${label} ${queue}</a>`
  }
  const links = (cursors[queue] ? link('Newest') : '') + (next ? link('Older', next) : '')
  const items = rows ? `<ul class="stack">${rows}</ul>` : empty(`No pending ${queue} on this page.`)
  return `<section aria-labelledby="${queue}-title"><h2 id="${queue}-title">${title}</h2>${items}${links ? `<nav aria-label="Browse ${queue}">${links}</nav>` : ''}</section>`
}

function reviewFeed(rt: Runtime, items: Review[]): string {
  const visible = items.filter(item => item.state === 'open' || item.state === 'flagged')
  return visible.map(item => {
    const display = moneyDisplay(rt, item.tool)
    const facts = (item.classes ?? []).map((entry: ClassAndFacts) => factsSentence(entry, display)).join('; ')
    return `<li data-review-id="${escape(item.id)}" data-review-state="${escape(item.state)}"><p class="row-title">${escape(actionName(rt, item.tool, uriOf(item.summary)))}${item.state === 'flagged' ? ' <span class="tag">Flagged</span>' : ''}</p><p class="meta">${escape(attribution(item))} · ${escape(facts)}</p>${actionSummary(item.summary, display)}<div class="actions">${action(`/agents/api/reviews/${encodeURIComponent(item.id)}/reviewed`, 'Mark reviewed', 'data-review-action="reviewed"')}${action(`/agents/api/reviews/${encodeURIComponent(item.id)}/flag`, 'Flag', 'class="secondary" data-review-action="flag"')}${item.undo.available ? action(`/agents/api/reviews/${encodeURIComponent(item.id)}/undo`, 'Undo', 'class="secondary" data-review-action="undo"') : ''}</div></li>`
  }).join('')
}

const hasAmount = (entry: ClassAndFacts) => entry.class === 'money' || entry.class === 'commitment'

// Keep the monetary facts visible before the buttons, even without a saved rule or summary.
function approvalSummary(rt: Runtime, item: Approval): string {
  const display = moneyDisplay(rt, item.tool)
  const amounts = (item.classes ?? []).filter(hasAmount)
    .map(entry => factsSentence(entry, display))
  const facts = amounts.length ? `<p class="meta">${escape(amounts.join('; '))}</p>` : ''
  return facts + actionSummary(item.summary, display)
}

function approvalFeed(rt: Runtime, items: Approval[]): string {
  const pending = items.filter(item => item.state === 'pending'), replaced = overtaken(items)
  return pending.map(item => `<li><a class="row-title" href="/agents/approvals/${segment(item.id)}" data-approval-id="${escape(item.id)}">${escape(actionName(rt, item.tool, uriOf(item.summary)))}</a><p class="meta">${escape(attribution(item))} · expires ${time(item.expires_at)}</p>${newer(replaced.get(item.id))}${approvalSummary(rt, item)}</li>`).join('')
}

/** Says that the agent asked again about the same item, on the request it asked first. */
const newer = (later: Approval | undefined) => later ? `<p class="notice" data-approval-overtaken>The agent later made <a href="/agents/approvals/${segment(later.id)}">another request for the same item</a>. Check which one you want before you approve this.</p>` : ''

/** Other requests of this kind, each shown in full. A tick approves that one with its own evidence and no other. */
function alsoWaiting(rt: Runtime, others: Approval[], form: string, lasting: boolean): string {
  if (!others.length) return ''
  const shown = others.slice(0, ALSO_SHOWN)
  return `<div data-also-waiting><h2>${others.length === 1 ? 'Also this one?' : `Also these ${others.length}?`}</h2><p class="meta">The same agent also waits for a yes to ${others.length === 1 ? 'this' : 'these'}. Tick any you want to approve with the one above. The others keep waiting.</p><ul class="also">${shown.map((item, index) => {
    const name = itemName(rt, item)
    return `<li><label class="choice"><input type="checkbox" form="${form}" data-also="/agents/api/approvals/${segment(item.id)}/approve" data-revision="${pretty(item.revision)}" data-summary="${escape(item.summary_sha256)}" data-name="${escape(name)}" aria-describedby="also-${index}"> ${escape(name)}</label><p class="meta">Expires ${time(item.expires_at)}</p><div id="also-${index}">${approvalSummary(rt, item)}</div></li>`
  }).join('')}</ul>${others.length > shown.length ? `<p><a href="/agents#approvals-title">See the other ${others.length - shown.length} on Agents</a></p>` : ''}${lasting ? `<p><button type="submit" form="${form}" name="yes" value="standing">Yes to those ticked, and to the one above and later ones</button></p><p><button type="submit" form="${form}" name="yes" value="once" class="secondary">Yes only to the one above and those ticked</button></p>`
    : `<p><button type="submit" form="${form}">Approve the one above and those ticked</button></p>`}</div>`
}
const ALSO_SHOWN = 20
/** "Send a reply: Ada Example", or the action alone where the tool names no target. */
function itemName(rt: Runtime, item: Approval): string {
  const target = item.summary && 'target' in item.summary ? item.summary.target : undefined, about = target?.name ?? target?.email
  return actionName(rt, item.tool, uriOf(item.summary)) + (about ? `: ${about}` : '')
}

const caller = (row: AuditRow) => row.tombstone ? 'Erased record' : `${row.agent.name} for ${row.sponsor.name}`
/** The agents' own reading, folded: it repeats every few minutes and nobody has to act on it. */
function readingList(rt: Runtime, reading: Reading[]): string {
  if (!reading.length) return ''
  const total = reading.reduce((sum, entry) => sum + entry.count, 0)
  return `<details data-agents-reading><summary>Reading by agents: ${total.toLocaleString('en')} ${total === 1 ? 'time' : 'times'}</summary><ul class="stack">${reading.map(({ row: saved, count }) => {
    const row: AuditRow = JSON.parse(saved)
    const status = row.outcome === 'done' || row.outcome === 'replayed' && !row.code ? 'Read' : activityOutcome(row.decision, row.outcome, row.code)
    return `<li><p class="row-title">${escape(actionName(rt, row.tool, row.resource))}</p><p class="meta">${escape(caller(row))} · ${escape(status)} · ${count.toLocaleString('en')} ${count === 1 ? 'time' : 'times'}, last ${time(row.at)}</p></li>`
  }).join('')}</ul></details>`
}
function activity(rt: Runtime, { work, reading }: { work: Work[]; reading: Reading[] }): string {
  return `<section aria-labelledby="activity-title"><h2 id="activity-title">Recent activity</h2>${work.length ? `<ul class="stack">${work.map(record => {
    const row: AuditRow = JSON.parse(record.row)
    const name = escape(actionName(rt, row.tool, row.resource) + (record.item && !row.tombstone ? `: ${record.item}` : ''))
    // Preserve the admission audit as history while showing current status on its link.
    const status = record.state && (row.outcome === 'pending' || row.outcome === 'running')
      ? approvalStatus(approvalState(record.state, record.expires, rt.now()), record.code, false, false)
      : row.standing_approval && row.outcome === 'done' ? 'Ran on the owner’s lasting yes' : activityOutcome(row.decision, row.outcome, row.code)
    return `<li><p class="row-title">${row.approval ? `<a href="/agents/approvals/${segment(row.approval.id)}">${name}</a>` : name}</p><p class="meta">${escape(caller(row))} · ${escape(status)} · ${time(row.at)}</p></li>`
  }).join('')}</ul>` : empty(reading.length ? 'Agents have only read so far.' : 'No agent activity yet.')}${readingList(rt, reading)}</section>`
}

function countTable(counts: Count[], since: number): string {
  const rows = counts.filter(row => row.count > 0)
  if (!rows.length) return ''
  return `<section aria-labelledby="week-title"><h2 id="week-title">This week</h2><p class="meta">Since ${time(since)}</p><table aria-labelledby="week-title"><thead><tr><th scope="col">Kind of action</th><th scope="col">Handled</th><th scope="col">Calls</th></tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${escape(className(row.class))}</th><td>${escape(decisionName(row.decision))}</td><td data-agents-count data-class="${escape(row.class)}" data-decision="${escape(row.decision)}">${row.count}</td></tr>`).join('')}</tbody></table></section>`
}

type GrantView = Awaited<ReturnType<typeof installerGrants>>[number]
const grantState: Record<string, string> = { active: 'Active', revoked: 'Revoked', superseded: 'Replaced by a newer grant', expired: 'Expired', key_withdrawn: 'Ended: its install key was withdrawn', job_withdrawn: 'Ended: the job is no longer offered', sponsor_changed: 'Ended: the owner changed' }
function grantList(grants: GrantView[]): string {
  if (!grants.length) return ''
  const live = new Set(grants.filter(grant => grant.state === 'active').map(grant => grant.agent.id))
  return `<section aria-labelledby="grants-title"><h2 id="grants-title">Agent grants</h2><p class="meta">Grants the installing agent gave itself under install authority. Revoking an agent ends its grants and refuses new ones.</p><ul class="stack">${grants.map(grant => `<li data-agent-grant="${escape(grant.id)}" data-agent-grant-state="${escape(grant.state)}"><p class="row-title">${escape(grant.agent.name)}</p><p class="meta">${escape(grant.job)}: ${escape(grant.scopes.join(', '))}</p><p class="meta">${escape(grantState[grant.state])} · granted ${time(grant.issued_at)} · ends ${time(grant.expires_at)}</p>${grant.state === 'active' && live.delete(grant.agent.id) ? action(`/agents/api/agents/${encodeURIComponent(grant.agent.id)}/revoke`, 'Revoke', `data-agent-revoke="${escape(grant.agent.id)}"`) : ''}</li>`).join('')}</ul></section>`
}

async function dashboard(rt: Runtime, request: Request, person: Person): Promise<Response> {
  const role = businessRole(rt.options.people, person), canAudit = role === 'owner' || role === 'editor'
  const today = Math.floor(rt.now() / 86400000), weekStart = (today - (new Date(rt.now()).getUTCDay() + 6) % 7) * 86400000
  const params = new URL(request.url).searchParams
  const approvals = queueCursor(params, 'approvalsAfter'), reviews = queueCursor(params, 'reviewsAfter')
  if (approvals === null || reviews === null) return shell(rt, 'Agents', '<h1>Invalid page</h1><a href="/agents">Open newest items</a>', 400, true)
  const cursors = { approvals, reviews }
  const [state, approvalPage, reviewPage, counts, recent] = await Promise.all([
    policyState(rt), approvalQueue(rt, person, approvals), reviewQueue(rt, person, reviews),
    canAudit ? rt.options.db.prepare("SELECT c.value AS class,json_extract(a.row,'$.decision') AS decision,count(*) AS count FROM agent_door_audit a,json_each(a.classes) c WHERE a.at>=? AND a.at<=? GROUP BY c.value,json_extract(a.row,'$.decision') ORDER BY c.value,decision")
      .bind(new Date(weekStart).toISOString(), new Date(rt.now()).toISOString()).all<Count>() : null,
    canAudit ? recentActivity(rt) : null,
  ])
  const paused = state.paused || state.localPaused, complete = publicState(rt, state).policy.complete
  const policy = canAudit ? setup(rt, state, role === 'owner') : ''
  let content = `<div class="heading"><div><h1>Agents</h1><p data-agents-state>${paused ? 'Agents are paused.' : 'Agents are on.'}</p>${state.paused ? '<p>Paused in Business.</p>' : ''}</div>${role === 'owner' ? `<div class="actions">${action('/agents/api/pause', state.localPaused ? 'Resume agents' : 'Pause agents', 'data-agents-pause', `<input type="hidden" name="paused" value="${!state.localPaused}">`)}</div>` : ''}</div>`
  if (canAudit && await pendingRetirement(rt.options.db, state.document)) content += `<p data-policy-retirement>${escape(retirementNotice)} <a href="${escape(rt.options.trust ? setupUrl(rt, state) : '#policy-title')}">${rt.options.trust ? 'Manage policy in Business' : 'Edit policy'}</a></p>`
  if (!complete) content += policy
  content += queueSection('approvals', approvalFeed(rt, approvalPage.items), cursors, approvalPage.next)
    + queueSection('reviews', reviewFeed(rt, reviewPage.items), cursors, reviewPage.next) || '<section aria-label="Waiting for you"><p>Nothing is waiting for you.</p></section>'
  if (offersStanding(rt)) content += standingList((await (await standingDoor(rt, new Request(request.url), person)).json() as { standing: Standing[] }).standing)
  if (recent) content += activity(rt, recent)
  if (counts) content += countTable(counts.results, weekStart)
  if (role === 'owner' && rt.options.installer) content += grantList(await installerGrants(rt))
  if (complete) content += policy
  return shell(rt, 'Agents', content + zone, 200, true)
}

const takeBack = (id: string) => action(`/agents/api/standing/${segment(id)}/take-back`, 'Take back', 'class="secondary" data-standing-action="take-back"')
const standingWords = (item: Standing) => item.words ?? 'This app no longer sends this kind.'
const resting = 'Not in use now: agents are paused, or company policy decides these itself.'
/** What the owner's lasting yeses let agents do, each with its take-back. */
function standingList(items: Standing[]): string {
  const active = items.filter(item => !item.revoked_at)
  if (!active.length) return ''
  return `<section aria-labelledby="standing-title"><h2 id="standing-title">Goes out without asking you</h2><p class="meta">You gave a lasting yes to these. Take one back and the next one asks you again, unless company policy decides it.</p><ul class="stack">${active.map(item => `<li data-standing-id="${escape(item.id)}"><a class="row-title" href="/agents/standing/${segment(item.id)}">${escape(standingWords(item))}</a><p class="meta">Since ${time(item.granted_at)}${item.in_force ? '' : ` · ${resting}`}</p><div class="actions">${takeBack(item.id)}</div></li>`).join('')}</ul></section>`
}
async function standingPage(rt: Runtime, request: Request, person: Person, id: string): Promise<Response> {
  const response = await standingDoor(rt, request, person, id)
  if (!response.ok) return shell(rt, 'Lasting yes', '<h1>Not found</h1><p>It does not exist, or it is not yours to see.</p><a href="/agents">Open Agents</a>', response.status)
  const { standing } = await response.json() as { standing: Standing }
  const state = standing.revoked_at ? 'taken-back' : standing.in_force ? 'in-force' : 'not-in-use'
  const status = standing.revoked_at ? `Taken back ${time(standing.revoked_at)}. The next one of this kind asks you again, unless company policy or a newer lasting yes decides it.` : standing.in_force ? 'Agents do this without asking you.' : resting
  return shell(rt, 'Lasting yes', `<h1>Your lasting yes</h1><section aria-label="Lasting yes"><p class="state" data-standing-state="${state}"><strong>${status}</strong></p><p>${escape(standingWords(standing))}</p><p class="meta">You said yes ${time(standing.granted_at)} on <a href="/agents/approvals/${segment(standing.granted_by_approval)}">the first request</a>.</p>${standing.revoked_at ? '' : takeBack(id)}</section><p><a href="/agents">Open Agents</a></p>${zone}`)
}

interface Mark { ref: string; name?: string; person: string; at: string }
const sponsorOf = (item: Approval) => typeof item.prepared_by.for === 'string' ? '' : item.prepared_by.for.id
/** Whether this person still has a decision to give on a request. */
async function undecidedBy(rt: Runtime, person: Person, item: Approval) {
  return (await matchingRefs(rt, person, sponsorOf(item), item.approvers)).some(ref => !(item.approvals as Mark[]).some(mark => mark.ref === ref))
}

/** What an approval left behind: nothing, or the lasting yes with the way to end it for the person who gave it. */
async function standsNow(rt: Runtime, request: Request, person: Person, approval: Approval): Promise<string> {
  if (!approval.standing) return `<p>${escape(approvalScope.after)}</p>`
  if (!approval.standing_approval) return `<p>${escape(standingScope.afterOnce)}</p>`
  const response = await standingDoor(rt, new Request(request.url), person, approval.standing_approval)
  if (!response.ok) return `<p>${escape(approval.standing.words)}</p><p class="meta">The owner gave a lasting yes and can take it back.</p>`
  const { standing } = await response.json() as { standing: Standing }
  if (standing.revoked_at) return `<p>${escape(standingScope.afterTakenBack)}</p>`
  return `<p data-approval-standing>${escape(standingWords(standing))}</p><p>${standing.in_force ? escape(standingScope.afterStanding) : resting} <a href="/agents/standing/${segment(standing.id)}" data-standing-link>Take it back</a></p>`
}

async function approvalPage(rt: Runtime, request: Request, person: Person, id: string): Promise<Response> {
  const response = await approvalDoor(rt, request, person, id)
  if (!response.ok) return shell(rt, 'Approval', '<h1>Request not found</h1><p>It does not exist, or it is not yours to see.</p><a href="/agents">Open Agents</a>', response.status)
  const { approval } = await response.json() as { approval: Approval }
  if (approval.code === 'subject_erased') return shell(rt, 'Approval', '<h1>Record erased</h1><p>This approval is closed because the record was erased.</p><a href="/agents">Open Agents</a>', 200)
  const eligible = await matchingRefs(rt, person, sponsorOf(approval), approval.approvers)
  const marks = approval.approvals as Mark[]
  const waiting = await undecidedBy(rt, person, approval)
  const evidence = `<input type="hidden" name="revision" value="${pretty(approval.revision)}"><input type="hidden" name="summary_sha256" value="${escape(approval.summary_sha256)}">`
  const name = actionName(rt, approval.tool, uriOf(approval.summary))
  const rules = (approval.rules ?? []).map(rule => {
    const facts = approval.classes?.find(entry => entry.class === rule.class)
    const answer = rule.do in answers ? answers[rule.do as keyof typeof answers] : words(rule.do)
    const measure = facts && !hasAmount(facts) ? measureText(facts) : ''
    return `${answer} for ${className(rule.class).toLowerCase()}${measure ? ` (${measure})` : ''}${rule.rule && rule.rule !== rule.class ? `, rule ${rule.rule}` : ''}`
  })
  let content = `<h1>${escape(name)}</h1><p class="lead">${escape(attribution(approval))}</p><section aria-label="Request"><p class="state" data-approval-state="${escape(approval.state)}"${approval.code ? ` data-approval-code="${escape(approval.code)}"` : ''}><strong>${escape(approvalStatus(approval.state, approval.code, waiting, eligible.length > 0))}</strong>${approval.state === 'pending' ? ` · expires ${time(approval.expires_at)}` : ''}</p>`
  if (marks.length) content += `<p class="meta">Approved by ${marks.map(mark => `${escape(mark.name ?? 'a person')}, ${time(mark.at)}`).join('; ')}</p>`
  const { declined, links } = approval
  if (declined) content += `<p class="meta">Declined by ${escape(declined.name)}, ${time(declined.at)}</p>${declined.reason ? `<p>Reason, which the agent can read:</p><div class="words" data-decline-reason>${escape(declined.reason)}</div>` : ''}`
  if (links?.length) content += `<p>Result: ${links.map(link => `<a href="${escape(link.url)}" rel="noreferrer" data-approval-result>${escape(link.name)}</a>`).join(', ')}</p>`
  const deciding = approval.state === 'pending' && waiting
  const queue = deciding || approval.state === 'executed' ? (await approvalQueue(rt, person)).items : []
  if (deciding) content += newer(overtaken(queue).get(approval.id))
  content += approvalSummary(rt, approval)
  if (deciding) {
    // Offer only what this person can decide.
    const others: Approval[] = []
    for (const item of alongside(queue, approval)) if (await undecidedBy(rt, person, item)) others.push(item)
    const url = `/agents/api/approvals/${segment(id)}`
    const lasting = approval.yes === 'standing'
    const plain = (scope: string) => `<p id="approval-scope" class="meta">${escape(scope)}</p><button type="submit" data-approval-action="approve" aria-describedby="approval-scope">Approve</button>`
    const answer = !approval.standing ? plain(others.length ? approvalScope.beforeTicked : approvalScope.before)
      : approval.yes === 'none' ? `<p class="notice">${escape(standingOver[approval.over!])}</p>`
      : lasting ? `<p data-approval-standing>${escape(approval.standing.words)}</p><p id="yes-standing" class="meta">${escape(standingScope.standing)}</p><p><button type="submit" name="yes" value="standing" data-approval-action="approve" aria-describedby="yes-standing">Yes, to this and later ones</button></p><p id="yes-once" class="meta">${escape(standingScope.once)}</p><p><button type="submit" name="yes" value="once" class="secondary" data-approval-action="approve-once" aria-describedby="yes-once">Yes to this one only</button></p>${others.length ? `<p class="meta">${escape(standingScope.ticked)}</p>` : ''}`
      : plain((kindTool(rt, approval.standing.surface)?.standing?.once ? standingScope.each : standingScope.policy) + (others.length ? ` ${standingScope.ticked}` : ''))
    content += `<div class="decide"><form id="approve-form" action="${url}/approve" method="post" data-json-action data-approve-also>${evidence}${answer}</form><form action="${url}/reject" method="post" data-json-action>${evidence}<label for="decline-reason">If you decline, why? (optional)</label><p id="decline-help" class="meta">The agent reads this with your answer.</p><textarea id="decline-reason" name="reason" rows="2" maxlength="${DECLINE_REASON_LENGTH}" aria-describedby="decline-help"></textarea><p><button type="submit" class="secondary" data-approval-action="reject">Decline</button></p></form>${approval.yes === 'none' ? '' : alsoWaiting(rt, others, 'approve-form', lasting)}</div>`
  } else if (approval.state === 'executed') {
    const others = alongside(queue, approval)
    content += `<div data-approval-stands><h2>What stands now</h2>${await standsNow(rt, request, person, approval)}${others.length ? `<p>Still waiting from the same agent:</p><ul class="items">${others.slice(0, ALSO_SHOWN).map(item => `<li><a href="/agents/approvals/${segment(item.id)}">${escape(itemName(rt, item))}</a></li>`).join('')}</ul>` : ''}</div>`
  }
  content += `<details><summary>Details</summary><dl class="fields"><div><dt>Policy</dt><dd>${rules.length ? escape(rules.join('; ')) : 'No rule was recorded.'}</dd></div><div><dt>Who decides</dt><dd>${escape(await approverNames(rt, approval.approvers))}</dd></div><div><dt>Policy version</dt><dd>${escape(approval.revision ?? 'Not set')}</dd></div><div class="id"><dt>Action</dt><dd>${escape(approval.tool)}</dd></div>${references(approval.summary)}</dl></details></section>`
  return shell(rt, name, content + zone)
}

/** Server-rendered person door. The JSON APIs use the same visibility-filtered queues. */
export async function agentPage(rt: Runtime, request: Request, person: Person | null): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return shell(rt, 'Agents', '<h1>Method not allowed</h1>', 405)
  const path = new URL(request.url).pathname
  if (!person || !person.active) return shell(rt, 'Agents', `<h1>Agents</h1><p>Sign in to see agent work.</p><a class="button" href="/signin?returnTo=${segment(path)}">Sign in</a>`)
  const read = request.method === 'HEAD' ? new Request(request.url, { method: 'GET', headers: request.headers }) : request
  let response: Response
  if (path === '/agents' || path === '/agents/') response = await dashboard(rt, read, person)
  else {
    const match = /^\/agents\/(approvals|standing)\/([^/]+)\/?$/.exec(path)
    if (!match) return shell(rt, 'Agents', '<h1>Not found</h1><a href="/agents">Open Agents</a>', 404)
    let id: string
    try { id = decodeURIComponent(match[2]) } catch { return shell(rt, 'Approval', '<h1>Not found</h1><p>This approval link is broken.</p><a href="/agents">Open Agents</a>', 400) }
    response = await (match[1] === 'standing' ? standingPage : approvalPage)(rt, read, person, id)
  }
  return request.method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response
}
