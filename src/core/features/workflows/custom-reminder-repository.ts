import { BookingCorrespondenceRepository } from "../delivery";
import { createId } from "../../shared/ids";
import { customReminderDefault, type CustomReminderInput } from "../../shared/custom-reminder";

type Rule = Omit<CustomReminderInput, "enabled"> & { id: string; enabled: number };
type Command = {
  id: string;
  bookingId: string;
  startAt: string;
  scheduledAt: string;
  state: "pending" | "processing" | "succeeded" | "failed";
  reason: string | null;
};

type DeliveryStatus = "sent" | "skipped" | "retrying" | "scheduled" | "processing" | "failed";
export type CustomReminderView = {
  settings: CustomReminderInput;
  deliveries: (Omit<Command, "state"> & { status: DeliveryStatus })[];
};

const skippedReasons = new Set(["booking_cancelled", "superseded_occurrence", "reschedule_requested", "reminder_offset_elapsed",
  "workflow_reminder_disabled", "workflow_authority_revoked", "restored_historical_command"]);

export class CustomReminderRepository {
  constructor(private readonly db: D1Database) {}

  eventExists(eventId: string) {
    return this.db.prepare("SELECT id FROM event_types WHERE id = ?").bind(eventId).first();
  }

  async read(eventId: string): Promise<CustomReminderView> {
    const rule = await this.db.prepare(`SELECT id, enabled, reminder_offset_minutes AS offsetMinutes, subject, text
      FROM workflow_rules WHERE event_type_id = ? AND reminder_offset_minutes IS NOT NULL AND removed_at IS NULL`)
      .bind(eventId).first<Rule>();
    if (!rule) return { settings: customReminderDefault, deliveries: [] };
    const { id, enabled, ...settings } = rule;
    const { results } = await this.db.prepare(`SELECT d.id, d.booking_id AS bookingId, o.start_at AS startAt,
      json_extract(d.payload_json, '$.customReminder.scheduledAt') AS scheduledAt, d.state, d.last_error_code AS reason
      FROM delivery_outbox d JOIN booking_occurrences o ON o.id = d.occurrence_id AND o.booking_id = d.booking_id
      WHERE d.kind = 'reminder' AND json_valid(d.payload_json) AND json_extract(d.payload_json, '$.customReminder.id') = ?
      ORDER BY d.created_at DESC, d.id DESC LIMIT 25`).bind(id).all<Command>();
    const deliveries: CustomReminderView["deliveries"] = results.map(({ state, reason, ...command }) => ({
      ...command, reason,
      status: state === "succeeded" ? "sent" : state === "failed" && reason && skippedReasons.has(reason) ? "skipped"
        : state === "pending" && reason ? "retrying" : state === "pending" ? "scheduled" : state,
    }));
    return { settings: { ...settings, enabled: enabled === 1 }, deliveries };
  }

  async save(eventId: string, operatorId: string, settings: CustomReminderInput, now: string) {
    const enabled = settings.enabled ? 1 : 0;
    const [saved] = await this.db.batch([
      this.db.prepare(`INSERT INTO workflow_rules
        (id, name, event_type_id, operator_id, enabled, enabled_at, subject, text, reminder_offset_minutes, created_at, updated_at)
        SELECT ?, 'Custom invitee reminder', id, ?, ?, ?, ?, ?, ?, ?, ? FROM event_types WHERE id = ?
        ON CONFLICT(event_type_id) WHERE reminder_offset_minutes IS NOT NULL AND removed_at IS NULL
        DO UPDATE SET operator_id = excluded.operator_id, enabled = excluded.enabled,
          enabled_at = CASE WHEN excluded.enabled = 1 AND workflow_rules.enabled = 1 THEN workflow_rules.enabled_at ELSE excluded.enabled_at END,
          subject = excluded.subject, text = excluded.text, reminder_offset_minutes = excluded.reminder_offset_minutes,
          version = workflow_rules.version + 1, updated_at = excluded.updated_at`)
        .bind(createId(), operatorId, enabled, settings.enabled ? now : null, settings.subject, settings.text, settings.offsetMinutes, now, now, eventId),
      ...(settings.enabled ? [] : [this.db.prepare(`UPDATE delivery_outbox
        SET state = 'failed', last_error_code = 'workflow_reminder_disabled', updated_at = ?
        WHERE kind = 'reminder' AND state = 'pending' AND json_valid(payload_json)
          AND json_extract(payload_json, '$.customReminder.id') = (
            SELECT id FROM workflow_rules WHERE event_type_id = ? AND reminder_offset_minutes IS NOT NULL AND removed_at IS NULL
          )`).bind(now, eventId)]),
    ]);
    return saved.meta.changes > 0;
  }

  async latestCorrespondence(eventId: string) {
    const booking = await this.db.prepare(`SELECT b.id, b.current_occurrence_id AS occurrenceId
      FROM bookings b WHERE b.event_type_id = ? AND b.state IN ('confirmed', 'rescheduled') AND b.imported = 0
      ORDER BY b.created_at DESC, b.id DESC LIMIT 1`).bind(eventId).first<{ id: string; occurrenceId: string }>();
    if (booking) return new BookingCorrespondenceRepository(this.db).read(booking.id, booking.occurrenceId, undefined, true);
  }
}
