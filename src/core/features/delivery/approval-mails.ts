import { createId } from "../../shared/ids";
import { renderBrandedMail } from "./branded-layout";
import { operatorRecipientAdmission } from "./operator-mail";

/** What an agent asked for. The mail says no more than this: who or what it is about stays on the signed-in page. */
export type WaitingApproval = { id: string; url: string; action: string };

/** Requests made within this time of the first share its mail. */
const gatherMs = 2 * 60_000;
/** After one mail, the next waits at least this long, so a busy agent never sends a stream of them. */
const quietMs = 10 * 60_000;
/** One mail links to this many requests, then to the page that holds them all. */
const listed = 10;

/** The operators who may be asked. The caller keeps those whom the request's own policy lets answer it. */
export async function approvalMailRecipients(binding: D1Database) {
  return (await binding.prepare("SELECT id,email,access_generation AS generation FROM operators WHERE removed_at IS NULL AND erased_at IS NULL ORDER BY email")
    .all<{ id: string; email: string; generation: number }>()).results;
}

/** Adds the request to the mail that is about to go to this operator, or starts one. */
export async function queueApprovalMail(binding: D1Database, recipient: { id: string; email: string; generation: number }, approval: WaitingApproval, now: number) {
  const timestamp = new Date(now).toISOString(), saved = JSON.stringify(approval);
  const operatorAccess = { id: recipient.id, generation: recipient.generation };
  const admission = operatorRecipientAdmission({ to: recipient.email, recipientRole: "operator", operatorAccess });
  const mine = "kind='mail_send' AND json_extract(payload_json,'$.messageKind')='approvals_waiting' AND json_extract(payload_json,'$.operatorAccess.id')=?";
  await binding.batch([
    binding.prepare(`UPDATE delivery_outbox SET payload_json=json_insert(payload_json,'$.approvals[#]',json(?)),updated_at=?
      WHERE ${mine} AND state='pending' AND attempts=0`).bind(saved, timestamp, recipient.id),
    binding.prepare(`INSERT INTO delivery_outbox(id,kind,idempotency_key,booking_id,occurrence_id,request_id,payload_json,state,attempts,next_attempt_at,last_error_code,succeeded_at,created_at,updated_at)
      SELECT ?,'mail_send',?,NULL,NULL,NULL,?,'pending',0,
        max(?,COALESCE((SELECT strftime('%Y-%m-%dT%H:%M:%fZ',max(next_attempt_at),?) FROM delivery_outbox WHERE ${mine}),'')),NULL,NULL,?,?
      WHERE changes()=0 AND ${admission.sql} ON CONFLICT(idempotency_key) DO NOTHING`).bind(
      createId(), `approval:${approval.id}:operator:${recipient.id}`,
      JSON.stringify({ to: recipient.email, recipientRole: "operator", operatorAccess, messageKind: "approvals_waiting", approvals: [approval] }),
      new Date(now + gatherMs).toISOString(), `+${quietMs / 1000} seconds`, recipient.id, timestamp, timestamp, ...admission.params),
  ]);
}

/** The mail as things stand when it goes: only requests that still wait. Nothing left to answer sends nothing. */
export async function approvalMail(binding: D1Database, approvals: WaitingApproval[], now: string) {
  const { results } = await binding.prepare(`SELECT id,json_extract(saved,'$.principal.agent.name') AS agent FROM agent_door_approvals
    WHERE state='pending' AND julianday(json_extract(saved,'$.expires_at'))>julianday(?) AND id IN (SELECT value FROM json_each(?))`)
    .bind(now, JSON.stringify(approvals.map(({ id }) => id))).all<{ id: string; agent: string | null }>();
  const waiting = approvals.flatMap(approval => { const row = results.find(({ id }) => id === approval.id); return row ? [{ ...approval, agent: row.agent ?? "An agent" }] : []; });
  if (!waiting.length) return undefined;
  const links = waiting.slice(0, listed).map(({ action, agent, url }) => ({ label: `${action} (${agent})`, href: url }));
  if (waiting.length > listed) links.push({ label: `See ${waiting.length - listed} more`, href: new URL("/agents", waiting[0].url).href });
  const one = waiting.length === 1, subject = one ? "A request waits for your yes" : `${waiting.length} requests wait for your yes`;
  const intro = `${one ? "An agent asked for something that needs" : "Agents asked for things that need"} your approval. Nothing happens until you answer. Sign in to see exactly what would change, then approve or reject it.`;
  return {
    subject,
    text: [intro, ...links.map(({ label, href }) => `${label}: ${href}`)].join("\n\n"),
    html: renderBrandedMail({ heading: subject, paragraphs: [intro], actions: links }),
  };
}
