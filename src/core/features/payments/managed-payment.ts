import { nextEventTimestampSql } from "../../shared/event-revision";
import { managedTargetQuery } from "../teams";
import type { EventTypeRecord } from "../event-types";

/** Write the source and all current copies together, then check every affected event's own settings. */
export function saveManagedPayment(
  db: D1Database,
  event: Pick<EventTypeRecord, "id" | "updatedAt">,
  now: string,
  sourceWrites: D1PreparedStatement[],
  copyWrites: (target: ReturnType<typeof managedTargetQuery>) => D1PreparedStatement[],
) {
  const target = managedTargetQuery(event.id, ["payment"]);
  const affected = `id IN (SELECT ? UNION ALL ${target.sql})`;
  return db.batch([
    db.prepare(`INSERT INTO managed_event_assertions(value)
      SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM event_types WHERE id=? AND updated_at=?)`).bind(event.id, event.updatedAt),
    ...sourceWrites,
    ...copyWrites(target),
    db.prepare(`INSERT INTO managed_payment_assertions(value)
      SELECT 0 WHERE EXISTS (SELECT 1 FROM managed_event_payment_conflicts WHERE ${affected})`).bind(event.id, ...target.params),
    db.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql} WHERE ${affected}`).bind(now, event.id, ...target.params),
  ]);
}
