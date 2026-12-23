import { hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import { renderBrandedMail } from "../delivery/mail";

const hour = 3_600_000, resend = hour / 6;
const sign = (eventId: string, email: string, expires: string, secret: string) => hashToken(`credit-email.v1:${eventId}:${email}:${expires}`, secret);

/** PAY-004: whether this is the code Dial mailed to that address for that event, and still current. */
export async function isMailedCode(code: string, eventId: string, email: string, secret: string, now: Date) {
  const [expires = "", signature] = code.split(".");
  return /^[0-9a-z]{6,10}$/u.test(expires) && parseInt(expires, 36) > now.getTime() && signature === await sign(eventId, email, expires, secret);
}

/** PAY-004: a client without their redemption code gets one at the address the credit belongs to. Known and unknown
 * addresses receive the same answer. One mail in ten minutes; the code opens nothing for another address or event. */
export async function mailCreditCode(db: D1Database, secret: string, business: string, event: { id: string; title: string }, email: string, clock: Date) {
  const slot = Math.floor(clock.getTime() / resend) * resend, expires = (slot + resend + hour).toString(36), now = nowIso();
  const code = `${expires}.${await sign(event.id, email, expires, secret)}`;
  const heading = "Your code for appointment credit", intro = `Enter this code under “Use appointment credit” when you book ${event.title}. It works for one hour, with this email address only. If you did not ask for it, you can ignore this mail.`;
  const payload = { messageKind: "credit_code", to: email, recipientRole: "invitee", inviteeActedAt: now, subject: heading, text: `${intro}\nCode: ${code}`, html: renderBrandedMail({ businessName: business, heading, intro, facts: [{ label: "Code", value: code }] }) };
  await db.prepare(`INSERT INTO delivery_outbox(id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
    SELECT ?,'mail_send',?||e.id,?,'pending',0,?,?,? FROM payment_entitlements e WHERE e.event_type_id=? AND e.purchaser_email_folded=? AND e.state IN ('active','past_due')
      AND NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=?) ORDER BY e.id LIMIT 1 ON CONFLICT(idempotency_key) DO NOTHING`)
    .bind(createId(), `credit-code:${expires}:`, JSON.stringify(payload), now, now, now, event.id, email, email).run();
}
