import { amountText, actionName, moneyDisplay, withoutIds, words, wordsAndLabels } from './page-words.ts'
import type { SavedApproval } from './approvals.ts'
import type { ClassAndFacts, PolicyState, Runtime } from './types.ts'
import { matchesRef } from './people.ts'
import { document_sha256 } from './policy/document.ts'
import { CATALOGUE } from './policy/catalogue.ts'
import { kindWords, ownerId } from './standing.ts'

/** What the owner's Business needs to put a waiting request on their Today. It tells whom the request belongs to and what it was
 * opened under, and holds no words of the request. CONTRACT: ADOPTING.md, "Show waiting requests in the Business". */
export interface BusinessRequest {
  business: string; owner: string; installation: string; native_owner: string; actor: string
  tool: string; rule: string; id: string; decision: string; summary_sha256: string; effect: string; url: string; expires_at: string
  policy: { catalogue: string; revision: number; sequence: number; digest: string }
  classes: ClassAndFacts[]
}
/** The Business tool that takes it. */
export const BUSINESS_REQUEST_TOOL = 'native_approval.reference'

const RULE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/
/** Built once, as the request opens. Null: no Business asked, or somebody other than its owner has to answer. */
export async function businessRequest(rt: Runtime, id: string, saved: SavedApproval, state: PolicyState): Promise<BusinessRequest | null> {
  const authority = saved.businessAuthority, { principal } = saved
  if (saved.door !== 'mcp' || principal.source !== 'business' || !authority || !state.document || !state.revision || !state.seq || saved.revision !== state.revision) return null
  const owner = await ownerId(rt, principal.person)
  if (owner !== authority.subject || saved.approvers.length !== 1 || !await matchesRef(rt, principal.person, principal.person.id, saved.approvers[0]!)) return null
  const rule = saved.result.decision?.classes.find(item => item.do === 'approval')?.rule ?? saved.evidence.company_policy?.rule
  return { business: authority.business, owner, installation: authority.installation, native_owner: principal.person.id, actor: principal.agent.id,
    tool: saved.tool, rule: rule && RULE.test(rule) ? rule : 'tool-rule', id, decision: saved.decision_id, summary_sha256: saved.summary_sha256,
    effect: saved.standing?.fingerprint ?? saved.digest, url: `${rt.options.origin}/agents/approvals/${id}`, expires_at: saved.expires_at,
    policy: { catalogue: CATALOGUE, revision: state.revision, sequence: state.seq, digest: await document_sha256(state.document) }, classes: saved.classes }
}

const size = (text: string) => new TextEncoder().encode(JSON.stringify(text)).byteLength
/** As much of the text as fits, whole characters only. */
function cut(text: string, chars: number, bytes: number): string {
  let kept = text.slice(0, chars)
  while (size(kept) > bytes) kept = kept.slice(0, Math.floor(kept.length * Math.min(0.95, bytes / size(kept))))
  return /[\ud800-\udbff]$/.test(kept) ? kept.slice(0, -1) : kept
}

/** The sentence on what a lasting yes covers. The Business refuses a whole answer over one that is longer. */
export const kindLine = (words: string) => {
  const kept = cut(words, 399, 2_400)
  return kept === words ? words : kept + '…'
}

/** The request in the tool's own words, as its approval page shows it: the act, whom it is for and exactly what goes out. */
export function describeRequest(rt: Runtime, saved: SavedApproval) {
  const { summary } = saved, shown = 'arguments' in summary || 'uri' in summary ? {} : summary
  const { texts, labels } = wordsAndLabels(shown), { target, recipients, amount, payee, role } = shown
  const facts = [...labels.map(withoutIds), ...(amount ? [`Amount: ${amountText(amount.value, amount.currency, moneyDisplay(rt, saved.tool)?.summary)}`] : []),
    ...(payee ? [`Payee: ${payee}`] : []), ...(role ? [`Role: ${role}`] : []), ...('uri' in summary ? [`Record: ${summary.uri}`] : []),
    ...('arguments' in summary ? Object.entries(summary.arguments).map(([key, value]) => `${words(key)}: ${typeof value === 'string' ? value : JSON.stringify(value)}`) : [])]
  let more = false
  const fit = (list: string[], chars: number, room: number) => {
    const kept: string[] = []
    for (const item of list.filter(item => item.trim())) {
      const line = cut(item, chars, room)
      if (line !== item) more = true
      if (kept.length === 50 || !line.trim()) { more = true; break }
      kept.push(line); room -= size(line)
    }
    return kept
  }
  const text = fit([texts.join('\n\n')], 30_000, 32_000)[0], lines = fit(facts, 1000, 12_000)
  const to = fit(recipients ?? (target?.email ? [target.email] : []), 320, 8_000), subject = fit([withoutIds(target?.name ?? '')], 300, 1_800)[0]
  const allows = saved.standing && kindWords(rt, saved.standing.surface)
  return { title: cut(actionName(rt, saved.tool), 120, 720), ...(subject ? { subject } : {}), ...(to.length ? { to } : {}), ...(text ? { text } : {}),
    ...(lines.length ? { lines } : {}), ...(more ? { more: true } : {}), ...(allows ? { allows: kindLine(allows) } : {}) }
}
