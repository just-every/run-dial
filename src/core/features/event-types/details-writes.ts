import { offeredLocations } from "./locations";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { createId, nowIso } from "../../shared/ids";
import { changedManagedEventFields, enforceManagedFields, readManagedEvent } from "../teams";
import { prepareManagedQuestionWrite } from "../teams/server";
import type { EventDetailsInput, EventTypeRecord } from "./repository";

/** Edit visible event details/questions while preserving independently edited windows. */
export async function replaceEventDetails(binding: D1Database, current: EventTypeRecord, input: EventDetailsInput) {
  const { id } = current;
  const timestamp = nowIso();
  const locks = (await readManagedEvent(binding, id))?.lockedFields ?? [];
  enforceManagedFields(changedManagedEventFields(current, input), locks);
  const questions = await prepareManagedQuestionWrite(binding, current, input.questions, timestamp, locks);
  const locations = offeredLocations(input);
  const questionWrites = questions.replace ? [
    binding.prepare("DELETE FROM event_questions WHERE event_type_id = ?").bind(id),
    ...input.questions.map((question, position) => binding.prepare(`
      INSERT INTO event_questions (id,event_type_id,public_key,position,kind,label,required,private,options_json,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM event_types WHERE id=?)
    `).bind(createId(), id, question.key ?? `q_${createId()}`, position, question.kind, question.label, Number(question.required),
      Number(question.private ?? false), JSON.stringify(question.options), timestamp, timestamp, id)),
  ] : [];
  const results = await binding.batch([
    ...questions.before,
    binding.prepare(`UPDATE event_types SET slug=?, title=?, description=?, duration_minutes=?, duration_options_json=?,
      group_capacity=CASE WHEN ? THEN ? ELSE group_capacity END, group_waitlist_enabled=COALESCE(?, group_waitlist_enabled), color=?, location_type=?, location_label=?, location_value=?,
      locations_json=?, listed=?, slot_increment_minutes=?, minimum_notice_minutes=?, booking_horizon_days=?, booking_horizon_mode=?,
      booking_start_date=?, booking_end_date=?, before_buffer_minutes=?, after_buffer_minutes=?, host_day_booking_limit=?,
      post_booking_redirect_json=?, updated_at=${nextEventTimestampSql} WHERE id=? RETURNING id`)
      .bind(input.slug, input.title, input.description, input.durationMinutes, JSON.stringify(input.durationOptionsMinutes ?? [input.durationMinutes]),
        Number(input.groupCapacity !== undefined), input.groupCapacity ?? null,
        input.groupWaitlistEnabled === undefined ? (input.groupCapacity === null ? 0 : null) : Number(input.groupWaitlistEnabled), input.color, locations[0].type, locations[0].label, locations[0].value,
        input.locations ? JSON.stringify(input.locations) : null, Number(input.listed), input.slotIncrementMinutes, input.minimumNoticeMinutes,
        input.bookingHorizonDays, input.bookingHorizonMode ?? "calendar_days", input.bookingStartDate ?? null, input.bookingEndDate ?? null,
        input.beforeBufferMinutes, input.afterBufferMinutes, input.hostDayBookingLimit,
        input.postBookingRedirect ? JSON.stringify(input.postBookingRedirect) : null, timestamp, id),
    ...questionWrites,
    ...questions.after,
  ]);
  return results[questions.before.length].results.length === 1;
}
