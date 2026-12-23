// November 2026 at an invented tutoring business on Calendly, as its saved API responses read on 2 December.
// The field names follow Calendly's public API reference, as docs/importing.md lists them. Every person is made up.
import { createHash } from "node:crypto";

const api = "https://api.calendly.com", user = `${api}/users/HARBOR`, minute = 60000;
export const capturedAt = "2026-12-02T15:00:00.000Z";
/** Chicago is six hours behind UTC from 1 November, five before it. */
const at = local => new Date(`${local}:00${local < "2026-11-01T02" ? "-05:00" : "-06:00"}`).toISOString();
const types = {
  lesson: { title: "Math lesson", minutes: 60, after: 15 },
  check: { title: "Progress check", minutes: 30 },
  workshop: { title: "Group workshop", minutes: 90, kind: "group" },
  trial: { title: "Free trial", minutes: 15, pooling_type: "round_robin" },
};
/** The month, with what Dial's rules make of each row, worked out by hand: hours 9-12 and 13-17 on weekdays, closed
 * on the 26th without a word on since when, and Dial's starting settings of 4 hours' notice, 60 days ahead, a start every 15 minutes, no buffers. */
export const month = [
  { n: 1, type: "lesson", start: "2026-11-02T09:00", made: "2026-10-20T12:00", dial: "offered", sold: true },
  { n: 2, type: "check", start: "2026-11-02T14:00", made: "2026-11-02T13:20", dial: "minimum notice" },
  { n: 3, type: "check", start: "2026-11-03T18:00", made: "2026-10-28T12:00", dial: "scheduled windows" },
  { n: 4, type: "lesson", start: "2026-11-04T09:00", made: "2026-10-21T12:00", dial: "offered", sold: true },
  { n: 5, type: "check", start: "2026-11-04T09:30", made: "2026-10-25T12:00", dial: "another visit" },
  { n: 6, type: "lesson", start: "2026-11-05T10:00", made: "2026-10-22T12:00", cancelled: "2026-10-30T12:00", dial: "offered" },
  { n: 7, type: "check", start: "2026-11-05T10:00", made: "2026-11-01T12:00", dial: "offered" },
  { n: 8, type: "lesson", start: "2026-11-06T13:00", made: "2026-10-10T12:00", noShow: true, dial: "offered", sold: true },
  { n: 9, type: "check", start: "2026-11-09T11:00", made: "2026-08-20T12:00", dial: "booking horizon" },
  { n: 10, type: "workshop", start: "2026-11-10T10:00", made: "2026-10-12T12:00", people: 3, dial: "does not come across", sold: true },
  { n: 11, type: "trial", start: "2026-11-11T09:00", made: "2026-11-05T12:00", dial: "does not come across", sold: true },
  { n: 12, type: "lesson", start: "2026-11-12T09:10", made: "2026-11-02T12:00", dial: "start increment" },
  { n: 13, type: "check", start: "2026-11-13T15:00", made: "2026-11-03T12:00", cancelled: "2026-11-11T10:00", movedTo: 14, dial: "offered" },
  { n: 14, type: "check", start: "2026-11-13T15:15", made: "2026-11-11T10:00", movedFrom: 13, dial: "offered" },
  { n: 15, type: "lesson", start: "2026-11-16T09:00", minutes: 45, made: "2026-11-04T12:00", dial: "no such length" },
  { n: 16, type: "check", start: "2026-11-26T10:00", made: "2026-11-05T12:00", dial: "Not known" },
  { n: 17, type: "check", start: null, made: "2026-11-05T12:00" },
  { n: 18, type: "check", start: "2026-11-17T13:00", made: null, dial: "Not known" },
  { n: 19, type: "check", start: "2026-11-30T16:30", made: "2026-11-10T12:00", dial: "offered" },
  { n: 20, type: "check", start: "2026-12-01T09:00", made: "2026-11-10T12:00" },
  { n: 21, type: "check", start: "2026-10-30T09:00", made: "2026-10-10T12:00" },
  { n: 22, type: "deleted", start: "2026-11-18T10:00", made: "2026-11-05T12:00", dial: "does not come across", sold: true },
  { n: 23, type: "check", start: "2026-11-20T10:00", made: "2026-11-01T12:00", cancelled: true, dial: "offered" },
  { n: 24, type: "check", start: "2026-11-20T10:00", made: "2026-11-15T12:00", dial: "offered" },
].map(row => ({ ...row, at: row.start && at(row.start) }));
/** The same table added up. */
export const totals = {
  cases: 21, offered: "10, and 2 not known", met: ["1", "0"], open: ["1 booked over", "6 left open; whether anybody would have booked them is not known"], noShows: "1", cancellations: "3, 1 of them moved to another time",
  refused: "9: 3 on a kind of event type a move does not bring, 1 of a length Dial does not offer, 1 outside the hours, 1 at too short notice, 1 too far ahead, 1 at the time of another visit, 1 off the start step. You could still have entered 2 of them yourself. Busy in another calendar: not known",
  mail: "9 confirmations when booked, 14 reminders (1 day and 1 hour before), 2 notices of a change or cancellation, for the 10 bookings offered. 1 cancelled booking without a cancellation time: later mail not known",
};

const page = collection => ({ collection, pagination: { count: collection.length, next_page: null, next_page_token: null, previous_page: null, previous_page_token: null } });
const event = n => `${api}/scheduled_events/HARBOR-${n}`, eventType = key => `${api}/event_types/HARBOR-${key}`, invitee = (n, person = 1) => `${event(n)}/invitees/${person}`;
const cancellation = row => row.cancelled ? { cancellation: { canceled_by: "Somebody", reason: "Private words", canceler_type: "invitee", ...(row.cancelled === true ? {} : { created_at: at(row.cancelled) }) } } : {};
function eventRow(row) {
  const type = types[row.type] ?? { title: "Winter offer", minutes: 30 }, end = row.at && new Date(Date.parse(row.at) + (row.minutes ?? type.minutes) * minute).toISOString();
  return { uri: event(row.n), event_type: eventType(row.type), name: `${type.title} with Pat Visitor ${row.n}`, meeting_notes_plain: null, meeting_notes_html: null, status: row.cancelled ? "canceled" : "active",
    start_time: row.at ?? "to be agreed", end_time: end ?? "to be agreed", created_at: row.made ? at(row.made) : "", updated_at: capturedAt, location: { type: "physical", location: "9 Harbor Lane" },
    invitees_counter: { active: row.cancelled ? 0 : row.people ?? 1, total: row.people ?? 1, limit: row.people ? 8 : 1 },
    event_memberships: [{ user, user_name: "Mara Quill", user_email: "mara@harborlane.example.com", buffered_start_time: row.at ?? "to be agreed", buffered_end_time: end ? new Date(Date.parse(end) + (type.after ?? 0) * minute).toISOString() : "to be agreed" }],
    event_guests: [], calendar_event: null, ...cancellation(row) };
}
const inviteeRows = row => Array.from({ length: row.people ?? 1 }, (_, person) => ({ uri: invitee(row.n, person + 1), event: event(row.n), name: `Pat Visitor ${row.n}`, first_name: null, last_name: null, email: `visitor-${row.n}-${person}@example.com`,
  timezone: "America/Chicago", status: row.cancelled ? "canceled" : "active", created_at: row.made ? at(row.made) : "", updated_at: capturedAt, questions_and_answers: [{ question: "Topic", answer: "Private words", position: 0 }],
  tracking: {}, text_reminder_number: null, rescheduled: Boolean(row.movedTo), old_invitee: row.movedFrom ? invitee(row.movedFrom) : null, new_invitee: row.movedTo ? invitee(row.movedTo) : null,
  cancel_url: `https://calendly.com/cancellations/HARBOR-${row.n}`, reschedule_url: `https://calendly.com/reschedulings/HARBOR-${row.n}`, routing_form_submission: null, payment: null,
  no_show: row.noShow ? { uri: `${api}/invitee_no_shows/HARBOR-${row.n}`, created_at: capturedAt } : null, reconfirmation: null, scheduling_method: null, invitee_scheduled_by: null, ...cancellation(row) }));

/** What `pnpm move-in:download-calendly --since 2026-10-30` saves, as an agent passes it. */
export function monthFiles(rows = month) {
  const rules = [...["monday", "tuesday", "wednesday", "thursday", "friday"].map(wday => ({ type: "wday", wday, intervals: [{ from: "09:00", to: "12:00" }, { from: "13:00", to: "17:00" }] })), { type: "date", date: "2026-11-26", intervals: [] }];
  const pages = [
    ["user", { resource: { uri: user, name: "Mara Quill", slug: "harbor-lane", email: "mara@harborlane.example.com", scheduling_url: "https://calendly.com/harbor-lane", timezone: "America/Chicago", avatar_url: null, created_at: capturedAt, updated_at: capturedAt } }],
    ["event_types", page(Object.entries(types).map(([key, type]) => ({ uri: eventType(key), name: type.title, active: true, booking_method: "instant", color: "#0099ff", created_at: capturedAt, updated_at: capturedAt, description_html: null, description_plain: null, duration: type.minutes, duration_options: null, internal_note: null,
      kind: type.kind ?? "solo", pooling_type: type.pooling_type ?? null, scheduling_url: `https://calendly.com/harbor-lane/${key}`, secret: false, slug: key, type: "StandardEventType", custom_questions: [], deleted_at: null, locations: [{ kind: "physical", location: "9 Harbor Lane" }] })))],
    ["schedules", page([{ uri: `${user}/availability_schedules/1`, default: true, name: "Working hours", user, timezone: "America/Chicago", rules }])],
    ...Object.keys(types).map(key => ["event_availability", page([{ event_type: eventType(key), availability_rule: { timezone: "America/Chicago", rules } }])]),
    ["scheduled_events", page(rows.map(eventRow))], ...rows.map(row => ["invitees", page(inviteeRows(row))]),
  ];
  const files = pages.map(([resource, body], index) => ({ resource, page: pages.slice(0, index + 1).filter(item => item[0] === resource).length, text: JSON.stringify(body) })).map(item => ({ ...item, name: `${item.resource}-${item.page}.json` }));
  const manifest = { version: 1, capturedAt, files: files.map(({ name, resource, page: number, text }) => ({ name, resource, page: number, size: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), capturedAt })) };
  return [{ name: "manifest.json", text: JSON.stringify(manifest) }, ...files.map(({ name, text }) => ({ name, text }))];
}
