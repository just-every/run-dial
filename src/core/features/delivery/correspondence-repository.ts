import { defaultCorrespondenceConfig, namedVariables, type CorrespondenceConfig, type CorrespondenceQuestion, type CorrespondenceValues } from "../../shared/correspondence";
import { formatTimeRange } from "./booking-mail-times";
import { savedWords } from "./saved-words";
import { isPerson, peopleSql, personOfBooking } from "../../shared/people-sql";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import { invitationManageUrl } from "../bookings";

/** What a business's own words can name about one visit. */
export type VisitFacts = {
  eventTypeId: string | null; eventTitle: string; inviteeName: string; hostName: string;
  inviteeTimezone: string; hostTimezone: string; lockedTimezone: string | null;
  startAt: string; endAt: string; locationType: string; locationLabel: string; locationValue: string; meetingUrl: string | null;
};
export type VisitAnswer = { key: string; label: string; value: string | string[] };
export type BookingCorrespondence = { config: CorrespondenceConfig; configured: boolean; invitationManageUrl?: string; values: CorrespondenceValues; questions: CorrespondenceQuestion[] };

export class BookingCorrespondenceRepository {
  constructor(private readonly binding: D1Database) {}
  async read(bookingId: string, occurrenceId: string, runtime?: RuntimeEnvironment): Promise<BookingCorrespondence | undefined> {
    const row = await this.binding.prepare(`SELECT COALESCE(current.templates_json,retained.templates_json) AS config,
      b.event_type_id AS eventTypeId,b.event_title AS eventTitle,b.invitee_name AS inviteeName,
      p.name AS hostName,b.invitee_timezone AS inviteeTimezone,b.host_timezone AS hostTimezone,
      presentation.locked_timezone AS lockedTimezone,o.start_at AS startAt,o.end_at AS endAt,
      b.location_type AS locationType,b.location_label AS locationLabel,b.location_value AS locationValue,b.meeting_url AS meetingUrl
      FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
      JOIN ${peopleSql} p ON ${isPerson(personOfBooking("b.id"))}
      LEFT JOIN event_correspondence current ON current.event_type_id=b.event_type_id
      LEFT JOIN booking_correspondence retained ON retained.booking_id=b.id
      LEFT JOIN booking_presentation presentation ON presentation.booking_id=b.id
      WHERE b.id=? AND o.id=?`)
      .bind(bookingId, occurrenceId).first<VisitFacts & { config: string | null }>();
    if (!row || row.config === null && !runtime) return undefined;
    const { config, ...facts } = row;
    const answers = await this.binding.prepare(`SELECT question_key AS key,question_label AS label,value_json AS value FROM booking_answers WHERE booking_id=? ORDER BY created_at`).bind(bookingId).all<{ key: string; label: string; value: string }>();
    const written = await this.compose(config, facts, answers.results.map(answer => ({ ...answer, value: JSON.parse(answer.value) as string | string[] })));
    return runtime && written.config.invitationManageLinkEnabled ? { ...written, invitationManageUrl: await invitationManageUrl(bookingId, runtime) } : written;
  }

  /** The business's saved words for a visit that is not saved yet, or undefined when it has none.
   * `bookingId` is the booking this would change. It keeps words of its own when its event type is gone. */
  async draft(facts: VisitFacts, answers: VisitAnswer[], bookingId: string | null): Promise<BookingCorrespondence | undefined> {
    const config = await savedWords(this.binding, { eventTypeId: facts.eventTypeId, bookingId });
    return config === null ? undefined : this.compose(config, facts, answers);
  }

  private async compose(saved: string | null, facts: VisitFacts, answers: VisitAnswer[]): Promise<BookingCorrespondence> {
    const questions = await this.binding.prepare(`SELECT COALESCE(public_key,'q_'||id) AS key,label,private FROM event_questions WHERE event_type_id=? ORDER BY position`).bind(facts.eventTypeId).all<{ key: string; label: string; private: number }>();
    // Without a current event, answer privacy cannot be inferred. Mail still uses
    // the invitee's own snapshots; shared calendar defaults include no answers.
    const metadata = questions.results.length ? questions.results.map(question => ({ ...question, private: question.private === 1 }))
      : answers.map(answer => ({ key: answer.key, label: answer.label, private: true }));
    const answerValues = Object.fromEntries(answers.map(({ key, value }) => [key, Array.isArray(value) ? value.join(", ") : value]));
    // Newly added questions have no answer on an older booking; absence is explicit.
    // So is a question that only the saved words still name, as those a booking keeps after it went to another event do.
    const config = saved === null ? defaultCorrespondenceConfig() : JSON.parse(saved) as CorrespondenceConfig;
    const named = Object.values(config.templates).flatMap(template => template ? namedVariables(template) : []).flatMap(name => name.startsWith("answer.") ? [name.slice(7)] : []);
    for (const key of [...metadata.map(question => question.key), ...named]) if (!Object.hasOwn(answerValues, key)) answerValues[key] = "Not answered";
    const zone = facts.lockedTimezone ?? facts.inviteeTimezone;
    return { config, configured: saved !== null,
      questions: metadata, values: {
      "invitee full name": facts.inviteeName, "invitee first name": facts.inviteeName.trim().split(/\s+/u)[0],
      "host name": facts.hostName, "event name": facts.eventTitle,
      "date and time": formatTimeRange(facts.startAt, facts.endAt, zone, Boolean(facts.lockedTimezone)),
      duration: `${(Date.parse(facts.endAt) - Date.parse(facts.startAt)) / 60_000} minutes`,
      location: facts.locationType === "google_meet" ? facts.meetingUrl ?? "Meeting link pending" : `${facts.locationLabel}: ${facts.locationValue}`,
      "manage link": "", message: "", answers: answerValues,
    } };
  }
}
