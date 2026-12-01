type EmbedEvent =
  | { type: "dial:date-selected"; date: string }
  | { type: "dial:booked"; bookingReference: string; redirectUrl?: string }
  | { type: "dial:rescheduled"; bookingReference: string; sequence: number }
  | { type: "dial:canceled"; bookingReference: string };

/** Keep capabilities and invitee details in the booking frame. */
export function postEmbedEvent(embedded: boolean, event: EmbedEvent) {
  if (!embedded || window.parent === window) return;
  const parent = new URLSearchParams(window.location.search).get("parent");
  if (!parent) return;
  try {
    if (new URL(parent).origin === parent) window.parent.postMessage(event, parent);
  } catch { /* Booking remains usable if the embedding parent is unavailable. */ }
}
