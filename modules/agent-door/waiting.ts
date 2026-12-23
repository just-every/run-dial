import type { approvalView } from './approvals.ts'

type Approval = ReturnType<typeof approvalView>

const agentOf = (item: Approval) => typeof item.prepared_by.agent === 'string' ? item.prepared_by.agent : item.prepared_by.agent.id
/** The one thing a request is about, when the tool names it: its native record, else the summary's target id. */
function subject(item: Approval): string | null {
  const { summary } = item
  if (summary?.nativeTarget) return `${summary.nativeTarget.kind} ${summary.nativeTarget.id}`
  return summary && 'target' in summary && summary.target?.id ? summary.target.id : null
}

/** Waiting requests that the same agent followed with a later one for the same action on the same item, each with that
 * later request. `items` are newest first. Both can still be decided: only a person knows whether the later one replaces
 * the earlier. */
export function overtaken(items: readonly Approval[]): Map<string, Approval> {
  const later = new Map<string, Approval>(), found = new Map<string, Approval>()
  for (const item of items) {
    const about = subject(item)
    if (about === null || !['pending', 'executing', 'executed', 'uncertain'].includes(item.state)) continue
    const key = JSON.stringify([agentOf(item), item.tool, about]), newer = later.get(key)
    if (newer && item.state === 'pending') found.set(item.id, newer)
    if (!newer) later.set(key, item)
  }
  return found
}

/** Other requests of the same kind from the same agent that wait beside `current`, oldest first. */
export function alongside(items: readonly Approval[], current: Approval): Approval[] {
  const replaced = overtaken(items)
  return items.filter(item => item.state === 'pending' && item.id !== current.id && item.tool === current.tool &&
    agentOf(item) === agentOf(current) && !replaced.has(item.id) && replaced.get(current.id)?.id !== item.id).reverse()
}
