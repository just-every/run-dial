import { confirmedAnalytics } from "./analytics";
import { postEmbedEvent } from "./embed-events";
import type { Confirmation } from "./types";

export type CommittedConfirmation = Confirmation & { bookingReference?: string; postBookingRedirectUrl?: string };

export function approvalCompletionUrl(value: string) {
  const url = new URL(value);
  url.searchParams.set("approvalCompletion", "1");
  return url.href;
}

export function safePostBookingRedirect(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

/** Only the initial committed confirmation emits a conversion; receipt/manage reads never do. */
export async function completeBooking(confirmation: CommittedConfirmation, embedded: boolean) {
  if (confirmation.bookingReference) await confirmedAnalytics(confirmation.bookingReference, embedded);
  const redirectUrl = safePostBookingRedirect(confirmation.postBookingRedirectUrl);
  if (!embedded) {
    if (redirectUrl) { window.location.assign(redirectUrl); return true; }
    return false;
  }
  const bookingReference = confirmation.bookingReference;
  if (bookingReference) postEmbedEvent(embedded, { type: "dial:booked", bookingReference, ...(redirectUrl ? { redirectUrl } : {}) });
  return false;
}
