import type { RuntimeEnvironment } from "../../shared/runtime-env";

type InvitationRuntime = Pick<RuntimeEnvironment, "SESSION_SECRET" | "APP_URL">;
const encoder = new TextEncoder();

async function signingKey(runtime: InvitationRuntime) {
  return crypto.subtle.importKey("raw", encoder.encode(runtime.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
function encodedSignature(signature: Uint8Array) {
  return btoa(String.fromCharCode(...signature)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function sign(material: string, runtime: InvitationRuntime) {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(runtime), encoder.encode(material));
  return encodedSignature(new Uint8Array(signature));
}

async function verify(material: string, encoded: string, runtime: InvitationRuntime) {
  const signature = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/") + "="), character => character.charCodeAt(0));
  return encodedSignature(signature) === encoded &&
    await crypto.subtle.verify("HMAC", await signingKey(runtime), signature, encoder.encode(material));
}

/** A stable, single-booking mail capability; never a booking-read capability. */
export async function invitationManageUrl(bookingId: string, runtime: InvitationRuntime) {
  const signature = await sign(`dial.invitation-manage.v1:${bookingId}`, runtime);
  return new URL(`/manage/invite/${bookingId}.${signature}`, runtime.APP_URL).toString();
}

export async function invitationBookingId(token: string, runtime: InvitationRuntime): Promise<string | undefined> {
  const parts = /^([0-9A-HJKMNP-TV-Z]{26})\.([A-Za-z0-9_-]{43})$/u.exec(token);
  if (!parts) return undefined;
  return await verify(`dial.invitation-manage.v1:${parts[1]}`, parts[2], runtime) ? parts[1] : undefined;
}

export type InvitationAction = "reschedule" | "cancel";
const actionMaterial = (action: InvitationAction, bookingId: string, occurrenceId: string, anchor: string, runtime: InvitationRuntime) =>
  `dial.invitation-action.v1:${new URL(runtime.APP_URL).origin}:${action}:${bookingId}:${occurrenceId}:${anchor}`;

/** The first manage-token row survives rotation and is excluded from archives. Its ID is never a manage credential. */
export async function invitationActionAnchor(db: D1Database, bookingId: string) {
  const row = await db.prepare("SELECT id FROM booking_manage_tokens WHERE booking_id = ? ORDER BY created_at, id LIMIT 1")
    .bind(bookingId).first<{ id: string }>();
  return row?.id;
}

export async function invitationActionUrls(bookingId: string, occurrenceId: string, anchor: string, runtime: InvitationRuntime) {
  async function url(action: InvitationAction) {
    const signature = await sign(actionMaterial(action, bookingId, occurrenceId, anchor, runtime), runtime);
    return new URL(`/manage/calendar/${action}/${bookingId}.${occurrenceId}.${signature}`, runtime.APP_URL).toString();
  }
  const [reschedule, cancel] = await Promise.all([url("reschedule"), url("cancel")]);
  return { reschedule, cancel };
}

export async function readInvitationAction(action: InvitationAction, token: string, runtime: InvitationRuntime, anchorFor: (bookingId: string) => Promise<string | undefined>) {
  const parts = /^([0-9A-HJKMNP-TV-Z]{26})\.([0-9A-HJKMNP-TV-Z]{26})\.([A-Za-z0-9_-]{43})$/u.exec(token);
  if (!parts) return undefined;
  const [, bookingId, occurrenceId, signature] = parts;
  const anchor = await anchorFor(bookingId);
  if (anchor && await verify(actionMaterial(action, bookingId, occurrenceId, anchor, runtime), signature, runtime)) return { bookingId, occurrenceId };
  return undefined;
}
