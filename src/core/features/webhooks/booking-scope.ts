/** Resolve ownership at the send boundary, including deliveries queued before a host transfer. */
export function bookingWebhookScope(bookingId: "d.booking_id" | "webhook_deliveries.booking_id") {
  return `(s.scope<>'host' OR ${bookingId} IS NULL OR EXISTS(SELECT 1 FROM booking_api_host_ownership b
    WHERE b.id=${bookingId} AND s.scope_id=b.host_id))`;
}
