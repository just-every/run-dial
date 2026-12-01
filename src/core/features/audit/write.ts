import { createId } from "../../shared/ids";
import type { ActivityAction, ActivityActor } from "./activity";

type ActivityChange =
  | { action: "event_published" | "requests_opened"; subjectKind: "event_type"; subjectId: string }
  | { action: Extract<ActivityAction, `workflow_${string}`>; subjectKind: "workflow"; subjectId: string };

/** Append only if the preceding single-record mutation in the D1 batch succeeded. */
export function activityAfterChange(db: D1Database, actor: ActivityActor, happenedAt: string, change: ActivityChange) {
  // Erasure can finish while a request is awaiting providers. Preserve the
  // fact without reintroducing a removed identity into the log.
  return db.prepare(`INSERT INTO workspace_activity(id, actor_type, actor_id, happened_at, action, subject_kind, subject_id)
    SELECT ?1, ?2, CASE
      WHEN ?2 = 'operator' AND NOT EXISTS (SELECT 1 FROM oa_operators WHERE id = ?3 AND status = 'active') THEN NULL
      WHEN ?2 = 'api_credential' AND NOT EXISTS (SELECT 1 FROM api_credentials WHERE id = ?3 AND workspace_id = 'default') THEN NULL
      ELSE ?3 END, ?4, ?5, ?6, ?7 WHERE changes() = 1`)
    .bind(createId(), actor.type, actor.id, happenedAt, change.action, change.subjectKind, change.subjectId);
}
