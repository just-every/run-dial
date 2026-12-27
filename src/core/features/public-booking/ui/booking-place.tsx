import type { Confirmation } from "./types";

/** Where a confirmed visit takes place, or the link that joins it. */
export function BookingPlace({ booking }: { booking: Confirmation }) {
  if (booking.state === "cancelled" || booking.location.state !== "ready") return null;
  const joinUrl = safeJoiningUrl(booking.location.value);
  return <><p>{booking.location.label}{booking.location.value && !joinUrl ? <>: {booking.location.value}</> : null}</p>{joinUrl ? <a className="pb-primary-link" href={joinUrl}>Join session</a> : null}</>;
}

export function safeJoiningUrl(value?: string) {
  if (!value) return undefined;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : undefined; }
  catch { return undefined; }
}
