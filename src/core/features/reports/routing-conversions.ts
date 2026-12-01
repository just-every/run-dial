import type { RoutingConversionRow } from "./catalog";

/** A cohort uses the submission date and each submission's outcome at report time. */
export async function routingConversions(
  db: D1Database, hostId: string, range: { from: string; to: string }, eventTypeId?: string,
) {
  const result = await db.prepare(`SELECT s.form_id AS formId, f.title AS formTitle, s.rule_id AS route, s.source,
      COUNT(s.booked_at) AS booked,
      SUM(CASE WHEN s.state = 'disqualified' THEN 1 ELSE 0 END) AS disqualified,
      SUM(CASE WHEN s.state = 'matched' AND s.booked_at IS NULL THEN 1 ELSE 0 END) AS abandoned
    FROM routing_submissions s
    JOIN routing_forms f ON f.id = s.form_id AND f.host_id = s.host_id
    WHERE s.host_id = ?1 AND s.created_at BETWEEN ?2 AND ?3
      AND (?4 IS NULL OR s.event_type_id = ?4)
      AND (s.conversion_tracked = 1 OR s.state = 'disqualified')
    GROUP BY s.form_id, f.title, s.rule_id, s.source
    ORDER BY f.title, s.form_id, s.rule_id, s.source`)
    .bind(hostId, range.from, range.to, eventTypeId ?? null).all<RoutingConversionRow>();
  return result.results;
}
