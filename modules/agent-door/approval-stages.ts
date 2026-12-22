import { refused } from './answers.ts'
import { approvalBatch, checkApproval, type ApprovalExecution } from './saved-authority.ts'
import type { Runtime, ToolContext } from './types.ts'

type Batch = NonNullable<ToolContext['approvalBatch']>
type Step = 'queue' | 'claim' | 'settle'
interface Active { rt: Runtime; execution: ApprovalExecution; next?: Step | 'busy' | 'done' | 'single' }
const active = new WeakMap<ToolContext, Active>()

export async function runApprovedMutation<T>(rt: Runtime, execution: ApprovalExecution, ctx: ToolContext, run: (writer: ToolContext) => Promise<T>) {
  const state: Active = { rt, execution }
  const writer = Object.freeze({ ...ctx, approvalBatch: async (...args: Parameters<Batch>) => {
    if (!active.has(writer) || state.next && state.next !== 'single') throw refused('approval_authority_lost')
    state.next = 'single'
    return approvalBatch(rt, execution)(...args)
  } })
  active.set(writer, state)
  try {
    const value = await run(writer)
    if (state.next && state.next !== 'done' && state.next !== 'single') throw new Error('incomplete_approval')
    return value
  } finally { active.delete(writer) }
}

/** One live Business runner. The seed binds each conditional primary to this
 * identity and its native authority. Never resume a staged runner from a job. */
export function approvalStages(ctx: ToolContext) {
  const state = active.get(ctx)
  if (!state || state.next) throw refused('approval_authority_lost')
  const { rt, execution } = state
  const { saved, seq, runner } = execution
  const target = saved.summary.nativeTarget, version = saved.expected_revision
  if (!runner || execution.committed || seq === null || !target || version === undefined || !saved.key ||
      saved.principal.operationId !== ctx.operationId) throw refused('approval_evidence_changed')
  const guard = {
    sql: `EXISTS(SELECT 1 FROM agent_door_approvals WHERE id=? AND saved=? AND approvals=? AND result IS NULL)
      AND EXISTS(SELECT 1 FROM agent_door_calls WHERE agent=? AND key=? AND digest=? AND decision_id=? AND state='pending')
      AND EXISTS(SELECT 1 FROM agent_door_audit a JOIN agent_door_usage u ON u.decision_id=a.id
        WHERE a.id=? AND a.agent=? AND u.agent=a.agent AND a.row=?)
      AND NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL)`,
    bindings: [execution.id, JSON.stringify(saved), runner.marks,
      ctx.agent.id, saved.claimKey ?? saved.key, saved.digest, saved.decision_id,
      runner.id, ctx.agent.id, runner.audit, saved.decision_id, ctx.operationId],
  }
  state.next = 'queue'
  const step = (name: Step, next: Step | 'done'): Batch => async (...args) => {
    if (active.get(ctx) !== state || state.next !== name) throw refused('approval_authority_lost')
    // Consume before yielding. A failed or ambiguous response never opens another attempt.
    state.next = 'busy'
    await checkApproval(rt, execution)
    await runner.recheck()
    if (!active.has(ctx)) throw refused('approval_authority_lost')
    const result = await approvalBatch(rt, execution, { guard, final: name === 'settle' })(...args)
    state.next = next
    return result
  }
  return Object.freeze({ approvalId: execution.id, decisionId: saved.decision_id, operationId: ctx.operationId,
    executionId: runner.id, seq, target: Object.freeze({ ...target }), version,
    queue: step('queue', 'claim'), claim: step('claim', 'settle'), settle: step('settle', 'done') })
}
