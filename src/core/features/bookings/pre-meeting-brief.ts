import type { AppServices } from "../../app/services";
import { nowIso } from "../../shared/ids";
import type { BookingRecord } from "./types";

export const briefHistoryLimit = 5;
export const bookingAnswerAnchor = (key: string) => `intake-answer-${key}`;

type BriefReads = Pick<AppServices, "clients" | "eventTypes">;

export type PreMeetingBrief = Awaited<ReturnType<typeof readPreMeetingBrief>>;

/** A live projection, so edits, alias merges and erasure follow the source records. */
export async function readPreMeetingBrief(services: BriefReads, booking: BookingRecord, includeHistory: boolean) {
  const { eventTypeId, id } = booking;
  const now = nowIso();
  const [event, prior] = await Promise.all([
    eventTypeId ? services.eventTypes.getEventType(eventTypeId) : undefined,
    includeHistory ? services.clients.previousAppointments(booking.inviteeEmail, id, booking.occurrence.startAt < now ? booking.occurrence.startAt : now, briefHistoryLimit) : undefined,
  ]);
  const submitted = new Map(booking.answers.map(answer => [answer.key, answer]));
  const answers = [];
  const missingAnswers = [];
  if (event) for (const question of event.questions) {
    // A removed or private question supplies no facts to the brief.
    if (!question.key || question.private) continue;
    const answer = submitted.get(question.key);
    if (answer && (Array.isArray(answer.value) ? answer.value.some(value => value.trim()) : answer.value.trim())) {
      answers.push({
        key: answer.key, label: answer.label, value: answer.value,
        source: `/app/bookings/${encodeURIComponent(id)}#${encodeURIComponent(bookingAnswerAnchor(answer.key))}`,
      });
    } else {
      missingAnswers.push({
        key: question.key, label: question.label, required: question.required,
        source: `/app/event-types/${encodeURIComponent(event.id)}/advanced`,
      });
    }
  }
  return {
    answers, missingAnswers,
    ...(prior && { previousAppointments: prior.map(({ id: appointmentId, ...facts }) => ({
      ...facts, source: `/app/bookings/${encodeURIComponent(appointmentId)}`,
    })) }),
  };
}
