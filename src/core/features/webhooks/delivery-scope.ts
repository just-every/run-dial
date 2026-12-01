/** Recheck host ownership for both queued deliveries and explicit retries. */
export function deliveryHostScope(delivery: "d" | "webhook_deliveries") {
  return `(s.scope<>'host' OR s.scope_id=CASE
    WHEN ${delivery}.booking_id IS NOT NULL THEN
      (SELECT host_id FROM booking_api_host_ownership WHERE id=${delivery}.booking_id)
    WHEN ${delivery}.event_type LIKE 'poll.%' THEN
      (SELECT h.host_id FROM meeting_polls p JOIN event_api_host_ownership h ON h.id=p.event_type_id
        WHERE p.id=json_extract(${delivery}.body_json,'$.data.pollId'))
    WHEN ${delivery}.event_type='routing.submitted.v1' THEN
      (SELECT CASE WHEN r.event_type_id IS NULL THEN r.host_id ELSE h.host_id END
        FROM routing_submissions r LEFT JOIN event_api_host_ownership h ON h.id=r.event_type_id WHERE r.id=${delivery}.event_id)
    ELSE (SELECT id FROM host_profiles WHERE singleton_key='default')
  END)`;
}
