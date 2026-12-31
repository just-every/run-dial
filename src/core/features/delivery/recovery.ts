import { deliveryStatusColumns, noticeColumns, type NoticeMetadata } from "./notice-metadata";
import { createId, nowIso } from "../../shared/ids";
import { neverRetried } from "../../shared/mail-refusals";
import { setAsideSql } from "../../shared/set-aside-mail";

// A definite refusal sent nothing. Its identity is spent, so a retry under it could never reach the provider.
const refusedByProvider = `EXISTS (SELECT 1 FROM base_mail_dispatch m WHERE m.state='rejected'
  AND m.delivery_id=COALESCE(json_extract(d.payload_json, '$.providerIdempotencyKey'), d.idempotency_key))`;

/** New retry commands retain ambiguous mail effect identity and never reopen completed work. */
export class DeliveryRecovery {
  constructor(private readonly db: D1Database) {}

  async list(bookingId: string) {
    const { results } = await this.db.prepare(`SELECT ${noticeColumns}, d.id, d.kind, d.occurrence_id AS occurrenceId,
      d.created_at AS createdAt, ${deliveryStatusColumns()}, d.attempts, json_extract(d.payload_json, '$.to') AS recipient,
      json_extract(d.payload_json, '$.subject') AS subject, d.last_error_code AS lastErrorCode,
      d.next_attempt_at AS nextAttemptAt, r.id AS retryId, ${deliveryStatusColumns("r")}
      FROM delivery_outbox d LEFT JOIN delivery_outbox r ON r.booking_id = d.booking_id AND r.idempotency_key = 'retry:' || d.id
      WHERE d.booking_id = ? AND (d.last_error_code IS NULL OR d.last_error_code NOT IN ${setAsideSql})
      ORDER BY d.created_at, d.id`).bind(bookingId).all<NoticeMetadata & {
        occurrenceId: string | null; createdAt: string; id: string; kind: string; state: string; attempts: number;
        recipient: string | null; subject: string | null; lastErrorCode: string | null; nextAttemptAt: string;
        retryId: string | null; retryState: string | null; suppressionReason: string | null; retrySuppressionReason: string | null;
      }>();
    return results.map(({ suppressionReason, retrySuppressionReason, ...row }) => ({
      ...row,
      ...(suppressionReason ? { suppressionReason, nextAttemptAt: null } : {}),
      ...(retrySuppressionReason ? { retrySuppressionReason } : {}),
    }));
  }

  async retry(bookingId: string, deliveryId: string) {
    const now = nowIso();
    const id = createId();
    const key = `retry:${deliveryId}`;
    const inserted = await this.db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
      SELECT ?, kind, ?, booking_id, occurrence_id, request_id, CASE WHEN kind = 'calendar_upsert' THEN json_set(payload_json, '$.conferencePollAttempt', 0, '$.conferencePollCycle', ?) WHEN kind IN ('mail_send', 'reminder') THEN CASE WHEN last_error_code IN ('bounced', 'permanent_delivery_failure') OR ${refusedByProvider} THEN json_remove(payload_json, '$.providerIdempotencyKey', '$.wireMail') ELSE json_set(payload_json, '$.providerIdempotencyKey', COALESCE(json_extract(payload_json, '$.providerIdempotencyKey'), idempotency_key)) END ELSE payload_json END, 'pending', 0, ?, ?, ? FROM delivery_outbox d
      WHERE d.id = ? AND d.booking_id = ? AND d.state = 'failed' AND d.last_error_code IS NOT 'operator_removed' AND d.last_error_code IS NOT 'operator_mail_outcome_unknown' AND d.last_error_code IS NOT 'mail_outcome_unknown' AND d.last_error_code IS NOT 'reschedule_requested'
        AND COALESCE(d.last_error_code, '') NOT IN (SELECT value FROM json_each(?))
        AND json_extract(d.payload_json, '$.operatorAccessRevoked') IS NOT 1
        AND json_extract(d.payload_json, '$.archiveHistorical') IS NOT 1
      AND ((d.occurrence_id IS NULL AND EXISTS (SELECT 1 FROM erased_calendar_targets e WHERE e.booking_id = d.booking_id AND e.archive_historical = 0 AND e.completed_at IS NULL))
        OR EXISTS (SELECT 1 FROM bookings b WHERE b.id = d.booking_id AND b.current_occurrence_id = d.occurrence_id
          AND ((d.kind = 'calendar_cancel' AND b.state = 'cancelled') OR (d.kind = 'mail_send' AND b.state = 'cancelled' AND json_extract(d.payload_json, '$.bookingState') = 'cancelled') OR (d.kind <> 'calendar_cancel' AND b.state IN ('confirmed', 'rescheduled')))))
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(id, key, id, now, now, now, deliveryId, bookingId, JSON.stringify(neverRetried)).run();
    if (inserted.meta.changes === 1) {
      await this.db.prepare("UPDATE bookings SET calendar_state = 'pending' WHERE id = ? AND EXISTS (SELECT 1 FROM delivery_outbox WHERE id = ? AND kind IN ('calendar_upsert', 'calendar_cancel'))").bind(bookingId, id).run();
      return { id, state: "pending" as const };
    }
    const retry = await this.db.prepare(`SELECT id, ${deliveryStatusColumns()} FROM delivery_outbox d WHERE booking_id = ? AND idempotency_key = ?`)
      .bind(bookingId, key).first<{ id: string; state: string; suppressionReason: string | null }>();
    return retry && !retry.suppressionReason ? { id: retry.id, state: retry.state } : retry;
  }
}
