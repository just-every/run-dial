import { createId } from "../../shared/ids";
import type { ActivityAction, ActivityActor } from "./activity";

type ActivityChange =
  | { action: "event_published" | "requests_opened"; subjectKind: "event_type"; subjectId: string }
  | { action: Extract<ActivityAction, `workflow_${string}`>; subjectKind: "workflow"; subjectId: string };

/** Append only if the preceding single-record mutation in the D1 batch succeeded. */
export function activityAfterChange(db: D1Database, actor: ActivityActor, happenedAt: string, change: ActivityChange) {
  return db.prepare(`INSERT INTO workspace_activity(id, actor_type, actor_id, happened_at, action, subject_kind, subject_id)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
    .bind(createId(), actor.type, actor.id, happenedAt, change.action, change.subjectKind, change.subjectId);
}
