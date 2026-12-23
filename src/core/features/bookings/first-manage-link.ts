import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import { createId } from "../../shared/ids";
import type { RuntimeEnvironment } from "../../shared/runtime-env";

const lifetimeMs = 90 * 24 * 60 * 60 * 1000;
export type FirstManageLink = { manageUrl: string; id: string; hash: string; expiresAt: string };

/** A booking made or moved in without mail keeps only the hash of its private link, so no mail can carry that link.
 * This is the one its first mail carries instead. It counts once the change that sends the mail has won. */
export async function firstManageLink(runtime: RuntimeEnvironment, startAt: string, now: string): Promise<FirstManageLink> {
  const token = createOpaqueToken();
  return { manageUrl: new URL(`/manage/${token}`, runtime.APP_URL).toString(), id: createId(), hash: await hashToken(token, runtime.SESSION_SECRET),
    expiresAt: new Date(Math.max(Date.parse(startAt), Date.parse(now)) + lifetimeMs).toISOString() };
}

/** For the cancellation's own batch, after its winning update and before its history: only the cancellation that won at `now` gets here once. */
export function cancelledManageLinkStatements(binding: D1Database, bookingId: string, link: FirstManageLink, now: string) {
  const won = "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND state = 'cancelled' AND cancelled_at = ?) AND NOT EXISTS (SELECT 1 FROM booking_history WHERE booking_id = ? AND action = 'cancelled')";
  return [
    binding.prepare(`UPDATE booking_manage_tokens SET rotated_at = ?, updated_at = ? WHERE booking_id = ? AND rotated_at IS NULL AND invalidated_at IS NULL AND ${won}`)
      .bind(now, now, bookingId, bookingId, now, bookingId),
    binding.prepare(`INSERT INTO booking_manage_tokens (id, booking_id, token_hash, expires_at, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${won}`)
      .bind(link.id, bookingId, link.hash, link.expiresAt, now, now, bookingId, now, bookingId),
  ];
}
