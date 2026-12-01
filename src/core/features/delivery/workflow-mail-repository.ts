import { workflowBookingEligible, workflowDue } from "../workflows";

const activeDispatch = `
  JOIN workflow_dispatches dispatch ON dispatch.outbox_id=delivery_outbox.id
  JOIN workflow_rules r ON r.id=dispatch.workflow_id AND r.version=dispatch.workflow_version
  JOIN oa_operators owner ON owner.id=r.operator_id
  JOIN bookings b ON b.id=dispatch.booking_id AND b.event_type_id=r.event_type_id
  JOIN booking_occurrences o ON o.id=b.current_occurrence_id
  WHERE b.id=delivery_outbox.booking_id AND o.id=delivery_outbox.occurrence_id
    AND b.invitee_email=json_extract(delivery_outbox.payload_json,'$.to')
    AND r.id=json_extract(delivery_outbox.payload_json,'$.workflowId')
    AND r.version=json_extract(delivery_outbox.payload_json,'$.workflowVersion')
    AND r.operator_id=json_extract(delivery_outbox.payload_json,'$.workflowCreatorId')
    AND r.enabled=1 AND r.removed_at IS NULL
    AND owner.status='active' AND owner.role='owner'
    AND ((r.trigger_kind='booking-created' AND ${workflowBookingEligible})
      OR (r.trigger_kind='no-show-rebooking' AND b.state IN ('confirmed','rescheduled')
        AND EXISTS (
          SELECT 1 FROM event_types event JOIN booking_attendance attendance ON attendance.booking_id=b.id
          WHERE event.id=r.event_type_id AND event.status='published' AND event.request_only=0
            AND attendance.status='no_show'
        ) AND EXISTS (SELECT 1 FROM host_profiles WHERE singleton_key='default')))`;

export const waitingForWorkflowMail = "workflow_waiting";
export const workflowMailReady = `EXISTS (SELECT 1 FROM (SELECT ? AS now) clock
  ${activeDispatch} AND ${workflowDue})`;
export const workflowMailBlocked = `${activeDispatch} AND NOT (${workflowDue})`;

export async function workflowMailStatus(db: D1Database, id: string, attempt: number, now: string) {
  const row = await db.prepare(`SELECT (SELECT CASE WHEN ${workflowDue} THEN 'ready' ELSE 'waiting' END
    FROM (SELECT ? AS now) clock ${activeDispatch}) AS status
    FROM delivery_outbox WHERE id=? AND state='processing' AND attempts=?`)
    .bind(now, id, attempt).first<{ status: "ready" | "waiting" | null }>();
  return row?.status ?? "revoked";
}

export async function parkWorkflowMail(db: D1Database, id: string, attempt: number, now: string) {
  await db.prepare(`UPDATE delivery_outbox SET state='pending', attempts=attempts-1,
    last_error_code=?, updated_at=? WHERE id=? AND state='processing' AND attempts=?`)
    .bind(waitingForWorkflowMail, now, id, attempt).run();
}
