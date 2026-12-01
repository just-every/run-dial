import { deriveOpaqueToken } from "../../platform/auth/tokens";
import type { MailMessage } from "../../platform/mail";
import { formatZonedTime } from "../../shared/timezone-lock";
import { installPublicOrigin } from "../../shared/public-origin";

export function waitlistToken(id: string, secret: string) {
  return deriveOpaqueToken(id, secret, "group-seat-offer");
}

export async function waitlistMail(db: D1Database, id: string, now: string, secret: string, appUrl: string, idempotencyKey: string): Promise<MailMessage | undefined> {
  const row = await db.prepare(`SELECT w.email,w.start_at AS startAt,w.expires_at AS expiresAt,w.timezone,
    e.slug,e.title,p.handle FROM active_group_waitlist w
    JOIN event_types e ON e.id=w.event_type_id JOIN host_profiles p ON 1=1
    WHERE w.id=? AND w.state='offered' AND w.expires_at>?`).bind(id, now)
    .first<{ email: string; startAt: string; expiresAt: string; timezone: string; slug: string; title: string; handle: string }>();
  if (!row) return undefined;
  const url = new URL(`/book/${row.handle}/${row.slug}`, installPublicOrigin(appUrl));
  url.hash = new URLSearchParams({ offer: `${id}.${await waitlistToken(id, secret)}` }).toString();
  const session = formatZonedTime(row.startAt, row.timezone);
  const deadline = formatZonedTime(row.expiresAt, row.timezone);
  return {
    to: row.email,
    subject: `A seat opened for ${row.title}`,
    text: `A seat opened for ${row.title}\nSession: ${session}\nClaim your seat by ${deadline}: ${url.href}\n\nUse the same email address you joined with. If the offer expires, the seat goes to the next person in line.`,
    idempotencyKey,
  };
}
