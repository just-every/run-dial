import { activityAfterChange, type ActivityActor } from "../audit";
import type { ProfileRecord } from "../host-profile";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { nowIso } from "../../shared/ids";
import type { EventTypeRecord } from "./repository";

/** Recheck the local prerequisites after provider reads and commit the audit fact with the transition. */
export async function writePublication(db: D1Database, event: EventTypeRecord, profile: ProfileRecord, actor: ActivityActor, requestsOnly: boolean) {
  const now = nowIso();
  const eligible = requestsOnly
    ? "alternative_requests_enabled = 1"
    : "location_type = ? AND EXISTS (SELECT 1 FROM recurring_availability_windows WHERE event_type_id = event_types.id)";
  const update = db.prepare(`UPDATE event_types SET status = 'published', request_only = ?, updated_at = ${nextEventTimestampSql}
    WHERE id = ? AND status = ? AND updated_at = ? AND ${eligible}
    AND EXISTS (SELECT 1 FROM host_profiles WHERE id = ? AND updated_at = ? AND handle = ? AND name = ? AND timezone = ?)
    RETURNING id`).bind(Number(requestsOnly), now, event.id, event.status, event.updatedAt,
    ...(requestsOnly ? [] : [event.locationType]), profile.id, profile.updatedAt, profile.handle, profile.name, profile.timezone);
  const statements = [update];
  if (event.status !== "published" || event.requestOnly !== requestsOnly) {
    statements.push(activityAfterChange(db, actor, now, {
      action: requestsOnly ? "requests_opened" : "event_published", subjectKind: "event_type", subjectId: event.id,
    }));
  }
  const [result] = await db.batch(statements);
  return result.results.length === 1;
}
