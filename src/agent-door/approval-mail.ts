import { matchingRefs } from "../../modules/agent-door/people.ts";
import type { AgentEvent, PeopleAdapter, Runtime } from "../../modules/agent-door/types.ts";
import { approvalMailRecipients, queueApprovalMail } from "../core/features/delivery";

/** A request that starts to wait is mailed to the operators who may answer it, and to nobody else. */
export async function mailApprovers(runtime: Runtime, people: PeopleAdapter, event: AgentEvent) {
  if (event.type !== "approval.pending") return;
  const { db, tools } = runtime.options, id = event.uri.slice(event.uri.lastIndexOf("/") + 1);
  const row = await db.prepare("SELECT saved FROM agent_door_approvals WHERE id=? AND state='pending'").bind(id).first<{ saved: string }>();
  if (!row) return;
  const saved = JSON.parse(row.saved) as { tool: string; approvers: string[]; principal: { person: { id: string } } };
  const action = tools.find(({ name }) => name === saved.tool)?.title ?? saved.tool;
  await Promise.all((await approvalMailRecipients(db)).map(async recipient => {
    const person = await people.person(recipient.id);
    if (person && (await matchingRefs(runtime, person, saved.principal.person.id, saved.approvers)).length) await queueApprovalMail(db, recipient, { id, url: event.uri, action }, Date.now());
  }));
}
