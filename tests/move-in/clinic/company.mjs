// A made-up clinic of five on Calendly, as its saved API responses read on Monday 4 January 2027.
// Everything here is invented. The field names follow Calendly's public API reference, as
// docs/importing.md lists them: /users/me, /event_types, /user_availability_schedules,
// /event_type_availability_schedules, /scheduled_events and /scheduled_events/{uuid}/invitees.
import { createHash } from "node:crypto";

const api = "https://api.calendly.com", site = "https://calendly.com";
export const capturedAt = "2027-01-04T06:30:00.000Z", weeks = 6;
const london = "Europe/London", newYork = "America/New_York", warsaw = "Europe/Warsaw", copenhagen = "Europe/Copenhagen";
/** Every date below is in January or February, when none of these zones changes its clock. */
const offsets = { [london]: "+00:00", [newYork]: "-05:00", [warsaw]: "+01:00", [copenhagen]: "+01:00" };
export const at = (date, time, zone) => new Date(`${date}T${time}:00${offsets[zone]}`).toISOString();
const plus = (instant, minutes) => new Date(Date.parse(instant) + minutes * 60000).toISOString();

/** One Dial holds one person's calendar, so each of the five gets their own. */
export const people = {
  zoe: { name: "Zoë Åkesson", zone: london },
  renee: { name: "Renée Dubois-O’Neill", zone: newYork },
  tomasz: { name: "Tomasz Łukasik", zone: warsaw, leave: ["2027-01-11", "2027-01-22"] },
  priya: { name: "Priya Nair", zone: london },
  soren: { name: "Søren Møller", zone: copenhagen, leave: ["2027-01-18", "2027-01-29"] },
};
const question = (name, type = "string", required = false, answer_choices = [], extra = {}) =>
  ({ name, type, required, answer_choices, enabled: true, include_other: false, ...extra });
/** The eleven live event types, then an old one that was switched off. The settings column is only on Calendly's screens. */
export const eventTypes = [
  { key: "intro", hosts: Object.keys(people), pooling: "round_robin", title: "Free intro call", slug: "intro", minutes: 15, place: { kind: "outbound_call" }, settings: { after: 5, notice: 120, horizon: 30, daily: 6 }, questions: [question("What brings you here?", "text", true)] },
  { key: "assessment", hosts: ["zoe"], title: "First assessment", slug: "first-assessment", minutes: 60, place: { kind: "physical", location: "2 Larkmere Yard, Room 1" }, settings: { before: 10, after: 15, notice: 1440, horizon: 42, daily: 4 }, questions: [question("Where does it hurt?", "text", true), question("Seen a physio before?", "single_select", true, ["Yes", "No"], { include_other: true }), question("Phone", "phone_number", true)] },
  { key: "followup", hosts: ["zoe"], title: "Follow-up", slug: "follow-up", minutes: 30, options: [30, 45], place: { kind: "physical", location: "2 Larkmere Yard, Room 1" }, settings: { after: 10, notice: 240, horizon: 60 }, questions: [question("Anything changed since last time?", "text")] },
  { key: "review", hosts: ["zoe", "soren"], pooling: "collective", title: "Joint case review", slug: "joint-review", minutes: 45, place: { kind: "google_conference" }, settings: { notice: 2880, horizon: 60 }, questions: [question("Case reference", "string", true)] },
  { key: "nutrition", hosts: ["renee"], title: "Nutrition plan", slug: "nutrition-plan", minutes: 45, place: { kind: "zoom_conference" }, settings: { before: 5, after: 10, notice: 720, horizon: 45, daily: 5 }, questions: [question("Diet", "multi_select", true, ["Vegetarian", "Vegan", "Gluten free", "None"]), question("Goals", "text", true)] },
  { key: "checkin", hosts: ["renee"], title: "Check-in", slug: "check-in", minutes: 20, place: { kind: "zoom_conference" }, settings: { after: 10, notice: 60, horizon: 30 }, questions: [] },
  { key: "sports", hosts: ["tomasz"], title: "Sports injury clinic", slug: "sports-injury", minutes: 60, place: { kind: "physical", location: "ul. Zdrowa 7, Kraków" }, settings: { before: 15, after: 15, notice: 1440, horizon: 60, daily: 3 }, questions: [question("Sport", "string", true), question("Date of injury", "string")] },
  { key: "rehab", hosts: ["tomasz"], title: "Rehab session", slug: "rehab", minutes: 30, place: { kind: "physical", location: "ul. Zdrowa 7, Kraków" }, settings: { after: 15, notice: 240, horizon: 60 }, questions: [] },
  { key: "counselling", hosts: ["priya"], secret: true, title: "Counselling", slug: "counselling", minutes: 50, place: { kind: "inbound_call", phone_number: "+44 20 7946 0182" }, settings: { before: 10, after: 10, notice: 1440, horizon: 60, daily: 5 }, questions: [question("Anything we should know?", "text")] },
  { key: "class", hosts: ["priya"], kind: "group", title: "Back care class", slug: "back-care", minutes: 60, place: { kind: "physical", location: "The Hall, 2 Larkmere Yard" }, settings: { before: 15, after: 15, horizon: 60 }, questions: [] },
  { key: "posture", hosts: ["soren"], title: "Posture check", slug: "posture-check", minutes: 45, place: { kind: "custom", location: "https://meet.example.com/soren" }, settings: { after: 15, notice: 480, horizon: 60, daily: 5 }, questions: [question("Do you sit at work?", "single_select", false, ["Yes", "No"])] },
  { key: "old", hosts: ["zoe"], off: true, title: "First assessment", slug: "first-assessment-old", minutes: 45, place: { kind: "physical", location: "11 Old Street" }, settings: {}, questions: [] },
];
const types = Object.fromEntries(eventTypes.map(type => [type.key, type]));
/** Addresses on the clinic's own do-not-contact note. Calendly's API has no such list. */
export const stopped = ["oskar@nowak.example.com", "k.obrien@example.net"];
/** Where old links are printed: what the team says when asked. */
export const printed = { intro: "website and leaflets", assessment: "business cards", followup: "Zoë's mail signature", counselling: "GP referral letters", class: "posters" };

const patients = ["Chloë Baptiste", "José Muñoz", "Anaïs Lefèvre", "Kenji Watanabe", "Oluwaseun Adeyemi", "Siobhán Ní Bhriain", "Marek Wiśniewski", "Lætitia Roux",
  "Priti Shah", "Björn Sigurðsson", "Hannah Cole", "Ibrahim Diallo", "Mei-Ling Tan", "Lucía Gómez", "Étienne Marchand", "Grace O'Hara"];
const zones = [london, newYork, "Asia/Tokyo", warsaw, "Australia/Sydney", copenhagen, "America/Los_Angeles", "Asia/Kolkata"];
const days = Array.from({ length: weeks * 7 }, (_, day) => new Date(Date.UTC(2027, 0, 4 + day)).toISOString().slice(0, 10)).filter(date => ![0, 6].includes(new Date(date).getUTCDay()));
const plan = { zoe: ["assessment", "followup", "intro", "review", "followup"], renee: ["nutrition", "checkin", "nutrition", "intro"], tomasz: ["sports", "rehab", "rehab"], priya: ["counselling", "counselling", "intro", "class"], soren: ["posture", "posture", "posture", "intro"] };
const counts = { zoe: 16, renee: 14, tomasz: 12, priya: 16, soren: 12 };
/** Seventy live bookings in the coming six weeks, each with the thing that makes it awkward. */
export const bookings = Object.entries(counts).flatMap(([host, count], h) => Array.from({ length: count }, (_, n) => {
  const type = plan[host][n % plan[host].length], name = patients[(n * 3 + h * 5) % patients.length], away = people[host].leave;
  let day = days[Math.floor(n * days.length / count)];
  // Nobody books into leave; Tomasz has one person left in his from before he asked for it.
  if (away && day >= away[0] && day <= away[1] && !(host === "tomasz" && n === 3)) day = days.find(date => date > away[1] && new Date(date).getUTCDay() === 1 + n % 5);
  return { ref: `${host}-${n + 1}`, host, type, name, day, time: `${String(9 + (n % 4) * 2).padStart(2, "0")}:00`, zone: zones[(n + h) % zones.length],
    email: `${name.normalize("NFD").replace(/[^a-z ]/giu, "").split(" ")[0].toLowerCase()}.${host}${n + 1}@example.com` };
}));
const booking = ref => bookings.find(item => item.ref === ref);
Object.assign(booking("zoe-2"), { guests: ["partner@example.org"] });
Object.assign(booking("tomasz-5"), { guests: ["coach@example.org", "parent@example.org"] });
Object.assign(booking("zoe-6"), { zone: null });
Object.assign(booking("soren-6"), { zone: null });
Object.assign(booking("renee-5"), { noPlace: true });
Object.assign(booking("renee-7"), { type: "deleted" });
// Two people booked back to back by hand, so the clear-up time of one runs into the next.
Object.assign(booking("zoe-5"), { day: booking("zoe-1").day, time: "10:00", type: "followup" });
Object.assign(booking("priya-5"), { name: "Oskar Nowak", email: stopped[0] });
// The same person booked the same thing twice.
Object.assign(booking("renee-9"), { name: booking("renee-10").name, email: booking("renee-10").email, type: "checkin" });
for (const item of bookings) if (item.type === "class") item.others = ["Ada Quist", "Noor Haddad", "Tom Birch"];

const typeOf = item => types[item.type] ?? { title: "Winter offer", minutes: 30, settings: {}, place: { kind: "zoom_conference" } };
export function span(item) {
  const start = at(item.day, item.time, people[item.host].zone);
  return { start, end: plus(start, typeOf(item).minutes) };
}
const uri = {
  user: host => `${api}/users/LARK${host.toUpperCase()}`,
  type: key => `${api}/event_types/LARK-${key}`,
  event: ref => `${api}/scheduled_events/LARK-${ref}`,
};
export const sourceUri = uri;
const place = item => {
  const { kind, location, phone_number } = typeOf(item).place;
  if (item.noPlace) return { type: "zoom", status: "initiated" };
  if (kind === "zoom_conference") return { type: "zoom", status: "pushed", join_url: `https://zoom.example.com/j/${item.ref}`, data: { id: item.ref } };
  if (kind === "google_conference") return { type: "google_conference", status: "pushed", join_url: `https://meet.google.com/${item.ref}` };
  if (kind === "outbound_call") return { type: "outbound_call", location: "+44 7700 900123" };
  if (kind === "inbound_call") return { type: "inbound_call", location: phone_number };
  return { type: kind, location };
};
const page = (collection, next = null) => ({ collection, pagination: { count: collection.length, next_page: next, next_page_token: null, previous_page: null, previous_page_token: null } });
const working = Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday"].map(day => [day, [{ from: "09:00", to: "12:30" }, { from: "13:00", to: "18:00" }]]));

function eventRow(item, state) {
  const type = typeOf(item), { start, end } = span(item), hosts = type.pooling === "collective" ? type.hosts : [item.host];
  return { uri: uri.event(item.ref), event_type: uri.type(item.type), name: type.title, meeting_notes_plain: null, meeting_notes_html: null,
    status: item.cancelled ? "canceled" : "active", start_time: start, end_time: end, created_at: item.created ?? "2026-12-12T09:12:44.518902Z", updated_at: state.capturedAt,
    location: place(item), invitees_counter: { active: item.cancelled ? 0 : 1 + (item.others?.length ?? 0), total: 1 + (item.others?.length ?? 0), limit: item.others ? 8 : 1 },
    event_memberships: hosts.map(host => ({ user: uri.user(host), user_name: people[host].name, user_email: `${host}@larkmere.example.com`,
      buffered_start_time: plus(start, -(type.settings.before ?? 0)), buffered_end_time: plus(end, type.settings.after ?? 0) })),
    event_guests: (item.guests ?? []).map(email => ({ email, created_at: "2026-12-12T09:12:44.518902Z", updated_at: "2026-12-12T09:12:44.518902Z" })), calendar_event: null };
}
function inviteeRows(item, state) {
  return [{ name: item.name, email: item.email }, ...(item.others ?? []).map(name => ({ name, email: `${name.split(" ")[0].toLowerCase()}.${item.ref}@example.com` }))].map(({ name, email }, n) => {
    const own = `${uri.event(item.ref)}/invitees/${n + 1}`;
    return { uri: own, event: uri.event(item.ref), name, first_name: null, last_name: null, email, timezone: item.zone, status: item.cancelled ? "canceled" : "active",
      created_at: "2026-12-12T09:12:44.518902Z", updated_at: state.capturedAt, questions_and_answers: (typeOf(item).questions ?? []).map((q, position) => ({ question: q.name, answer: q.answer_choices[0] ?? `Réponse ${position + 1}`, position })),
      tracking: {}, text_reminder_number: null, rescheduled: Boolean(item.movedTo), old_invitee: null, new_invitee: item.movedTo ? `${uri.event(item.movedTo)}/invitees/1` : null,
      cancel_url: `${site}/cancellations/LARK-${item.ref}`, reschedule_url: `${site}/reschedulings/LARK-${item.ref}`,
      routing_form_submission: null, payment: null, no_show: null, reconfirmation: null, scheduling_method: null, invitee_scheduled_by: null };
  });
}
/** Rows from before the move: three past, one cancelled and one older than the clinic's current types. */
const history = host => [{ day: "2026-12-14", time: "09:00" }, { day: "2026-12-15", time: "11:00" }, { day: "2019-02-28", time: "09:00" }, { day: "2027-01-20", time: "17:00", cancelled: true }]
  .map((item, n) => ({ ref: `${host}-old${n + 1}`, host, type: plan[host][0], name: "Old Row", email: `old${n + 1}.${host}@example.com`, zone: london, ...item }));

/** What `pnpm move-in:download-calendly` saves for one person. `list` is the live bookings at that moment. */
export function capture(host, list = bookings, state = { capturedAt }) {
  const own = eventTypes.filter(type => type.hosts.includes(host)), person = people[host];
  const mine = [...history(host), ...list.filter(item => typeOf(item).pooling === "collective" ? typeOf(item).hosts.includes(host) : item.host === host)];
  const pages = [];
  const add = (resource, body) => pages.push({ resource, page: pages.filter(item => item.resource === resource).length + 1, body });
  add("user", { resource: { uri: uri.user(host), name: person.name, slug: `larkmere-${host}`, email: `${host}@larkmere.example.com`, scheduling_url: `${site}/larkmere-${host}`, timezone: person.zone, time_notation: "24h", avatar_url: null, created_at: "2021-03-01T10:00:00.000000Z", updated_at: state.capturedAt, current_organization: `${api}/organizations/LARKMERE`, resource_type: "User", locale: "en" } });
  add("event_types", page(own.map((type, position) => ({ uri: uri.type(type.key), name: type.title, active: !type.off, booking_method: "instant", color: "#0099ff", created_at: "2021-03-01T10:00:00.000000Z", updated_at: state.capturedAt,
    description_html: `<p>${type.title}</p>`, description_plain: type.title, duration: type.minutes, duration_options: type.options ?? null, internal_note: null, kind: type.kind ?? "solo", pooling_type: type.pooling ?? null,
    profile: { name: person.name, owner: uri.user(host), type: type.pooling ? "Team" : "User" }, scheduling_url: `${site}/${type.pooling ? "larkmere" : `larkmere-${host}`}/${type.slug}`, secret: Boolean(type.secret), slug: type.slug, type: "StandardEventType",
    custom_questions: type.questions.map((item, index) => ({ ...item, position: index })), deleted_at: null, admin_managed: false, locations: [type.place], position, locale: "en" })), `${api}/event_types?page_token=next`));
  add("event_types", page([]));
  const rules = [...Object.entries(working).map(([wday, intervals]) => ({ type: "wday", wday, intervals })), { type: "wday", wday: "saturday", intervals: [] }, { type: "date", date: "2026-12-25", intervals: [] },
    ...(person.leave ? days.filter(date => date >= person.leave[0] && date <= person.leave[1]).map(date => ({ type: "date", date, intervals: [] })) : [])];
  const schedule = `${uri.user(host)}/availability_schedules/1`;
  add("schedules", page([{ uri: schedule, default: true, name: "Working hours", user: uri.user(host), timezone: person.zone, rules }]));
  for (const type of own) add("event_availability", page([{ event_type: uri.type(type.key), availability_rule: { timezone: person.zone, rules } }]));
  add("scheduled_events", page(mine.map(item => eventRow(item, state))));
  for (const item of mine) add("invitees", page(inviteeRows(item, state)));
  const files = pages.map(({ resource, page: number, body }) => ({ name: `${resource}-${number}.json`, resource, page: number, bytes: Buffer.from(JSON.stringify(body)) }));
  const manifest = { version: 1, capturedAt: state.capturedAt, files: files.map(({ name, resource, page: number, bytes }) => ({ name, resource, page: number, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), capturedAt: state.capturedAt })) };
  return [{ name: "manifest.json", bytes: Buffer.from(JSON.stringify(manifest)) }, ...files.map(({ name, bytes }) => ({ name, bytes }))];
}
