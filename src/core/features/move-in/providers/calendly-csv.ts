import { sha256 } from '../../../../../modules/import-kit/src/provenance/identity.ts';
import { validZone } from '../model';
import { importLimits, type SourceData } from '../calendly-source';
import type { ExternalSource, SourceLoss } from '../external-source';
import { calendlyCsvInstant } from './calendly-csv-time';

type CsvRow = Record<string, string>;
type Event = SourceData['scheduled_events'][number];
const requiredColumns = [
  'User Name', 'Invitee Name', 'Invitee Email', 'Invitee Time Zone', 'Event Type Name',
  'Start Date & Time', 'End Date & Time', 'Location', 'Event Created Date & Time',
  'Canceled', 'Event UUID', 'Invitee UUID',
];
const attributionColumns = {
  'UTM Source': 'utm_source', 'UTM Medium': 'utm_medium', 'UTM Campaign': 'utm_campaign',
  'UTM Term': 'utm_term', 'UTM Content': 'utm_content',
} as const;
const consumed = new Set([
  ...requiredColumns, 'User Email', 'Invitee First Name', 'Invitee Last Name', 'Guest Email(s)',
  ...Object.keys(attributionColumns),
]);
const noNativeField = 'This column is outside Dial’s saved-booking import and is not copied into native records.';
const slug = (value: string) => value.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 70).replace(/-$/u, '');

function sourceUuid(value: string, column: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new Error(`${column} must contain a Calendly UUID.`);
  }
  return value.toLowerCase();
}

function sourceZone(value: string) {
  try {
    const zone = new Intl.DateTimeFormat('en', {timeZone: value}).resolvedOptions().timeZone;
    return validZone(zone) ? zone : null;
  } catch {
    return null;
  }
}

function bookingLocation(value: string) {
  if (/^https:\/\/[^\s]+$/iu.test(value)) return {type: 'custom', join_url: value};
  if (/^(?:tel:)?\+?[\d ().-]+$/iu.test(value) && /\d{3}/u.test(value)) {
    return {type: 'inbound_call', phone_number: value};
  }
  return {type: 'physical', location: value};
}

function inviteeAnswers(row: CsvRow, drop: (field: string, reason: string) => void) {
  return Object.keys(row).flatMap(column => {
    const position = /^Question ([1-9]\d*)$/u.exec(column)?.[1];
    if (!position) return [];
    const response = `Response ${position}`, question = row[column], answer = row[response];
    if (!question && !answer) return [];
    if (!question || answer === undefined) {
      drop(question ? column : response, 'The exported question and response are incomplete.');
      return [];
    }
    return [{position: Number(position), question, answer}];
  }).sort((left, right) => left.position - right.position);
}

export function readCalendlyCsv(headers: string[], rows: CsvRow[], zone?: string): ExternalSource {
  if (!requiredColumns.every(column => headers.includes(column))) {
    throw new Error('Choose the scheduled meetings CSV downloaded through Calendly → Calendar → Export.');
  }
  if (!rows.length) throw new Error('This Calendly CSV has no meetings. Export a date range with meetings.');
  if (rows.length > importLimits.maxRecords) throw new Error('The Calendly CSV exceeds the source record limit.');
  if (zone && !validZone(zone)) throw new Error('Choose a valid Calendly CSV time zone.');

  const hostName = rows[0]['User Name'].trim();
  const hostEmail = rows[0]['User Email']?.trim().toLowerCase() ?? '';
  if (!hostName || rows.some(row => row['User Name'].trim() !== hostName
    || (row['User Email']?.trim().toLowerCase() ?? '') !== hostEmail)) {
    throw new Error('This Calendly CSV must be for one host. Filter Calendly Calendar to one host before exporting.');
  }
  const account = `https://calendly-csv.invalid/${sha256(hostEmail || hostName)}`;
  const user = {uri: account, name: hostName, slug: slug(hostName) || 'calendly-host', timezone: zone ?? 'UTC'};
  const data: SourceData = {user: [user], event_types: [], schedules: [], event_availability: [], scheduled_events: [], invitees: []};
  const losses: SourceLoss[] = [];
  const loss = (resource: SourceLoss['resource'], sourceId: string, field: string, reason: string) =>
    losses.push({resource, sourceId, field, reason});

  for (const column of headers) {
    const answer = /^Response ([1-9]\d*)$/u.exec(column)?.[1];
    if (!consumed.has(column) && !/^Question [1-9]\d*$/u.test(column) && !(answer && headers.includes(`Question ${answer}`))) {
      loss('user', account, column, noNativeField);
    }
  }
  loss('user', account, 'User Email', 'Used to identify the export’s host. No operator or mailing identity is created.');
  loss('user', account, 'Host handle and time zone', `The CSV has no host handle or time zone. A new Dial profile uses a handle derived from User Name and ${user.timezone} unless you choose another Dial host zone.`);
  loss('user', account, 'Invitee First Name and Invitee Last Name', 'Dial has one invitee name. The split parts are combined when Invitee Name is blank.');
  if (zone) loss('user', account, 'CSV timestamps without offsets', `Interpreted in ${zone} as selected for this review.`);

  const meetings = new Map<string, Event>();
  const durations = new Map<string, {name: string; observed: Map<number, number>}>();
  const inviteeIds = new Set<string>();
  const bookingLosses = new Map<string, {event: string; field: string; reason: string}>();
  for (const [index, raw] of rows.entries()) {
    try {
      const value = (key: string) => raw[key]?.trim() ?? '';
      const title = value('Event Type Name');
      if (!title) throw new Error('Event Type Name is required.');
      const uri = `https://api.calendly.com/scheduled_events/${sourceUuid(value('Event UUID'), 'Event UUID')}`;
      const invitee = `${uri}/invitees/${sourceUuid(value('Invitee UUID'), 'Invitee UUID')}`;
      if (inviteeIds.has(invitee)) throw new Error('An Invitee UUID repeats for this event.');
      inviteeIds.add(invitee);
      const drop = (field: string, reason: string) => bookingLosses.set(JSON.stringify([uri, field]), {event: uri, field, reason});
      const status = value('Canceled').toLowerCase();
      if (!['yes', 'no', 'true', 'false'].includes(status)) throw new Error('Canceled needs a Yes, No, True or False value.');
      const active = status === 'no' || status === 'false';
      const start = calendlyCsvInstant(value('Start Date & Time'), zone);
      const end = calendlyCsvInstant(value('End Date & Time'), zone);
      const created = calendlyCsvInstant(value('Event Created Date & Time'), zone);
      const length = (Date.parse(end) - Date.parse(start)) / 60_000;
      const eventType = `${account}/event-types/${sha256(title)}`;
      const duration = durations.get(eventType) ?? {name: title, observed: new Map()};
      if (Number.isInteger(length) && length >= 5 && length <= 480) duration.observed.set(length, (duration.observed.get(length) ?? 0) + 1);
      durations.set(eventType, duration);

      const location = bookingLocation(value('Location'));
      const meeting = meetings.get(uri) ?? {
        uri, event_type: eventType, name: title, status: 'canceled', start_time: start, end_time: end, created_at: created,
        location, invitees_counter: {active: 0, total: 0, limit: 1}, event_memberships: [], event_guests: [],
      };
      if (meeting.event_type !== eventType || meeting.start_time !== start || meeting.end_time !== end
        || meeting.created_at !== created || JSON.stringify(meeting.location) !== JSON.stringify(location)) {
        throw new Error('Rows for the same Event UUID disagree on the event type, times or location.');
      }
      meeting.invitees_counter.active += Number(active);
      meeting.invitees_counter.total++;
      if (active) meeting.status = 'active';
      if (value('Guest Email(s)')) {
        meeting.event_guests = [true];
        drop('Guest Email(s)', 'Dial skips meetings with additional guests under the single-invitee import rule.');
        // Include valid guest identities for erasure of the exact original, even on skipped bookings.
        for (const email of value('Guest Email(s)').split(/[,;\s]+/u).filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))) {
          const guest = `${uri}/csv-guests/${sha256(email.toLowerCase())}`;
          if (inviteeIds.has(guest)) continue;
          inviteeIds.add(guest);
          data.invitees.push({uri: guest, event: uri, name: '', email, timezone: null, status: 'guest', created_at: created, questions_and_answers: []});
        }
      }
      meetings.set(uri, meeting);
      const attribution = Object.fromEntries(Object.entries(attributionColumns).flatMap(([column, key]) => {
        const entry = value(column);
        if (entry.length > 500) drop(column, 'Exceeds Dial’s 500-character attribution limit.');
        return entry && entry.length <= 500 ? [[key, entry]] : [];
      }));
      data.invitees.push({
        uri: invitee, event: uri, name: value('Invitee Name') || [value('Invitee First Name'), value('Invitee Last Name')].filter(Boolean).join(' '),
        email: value('Invitee Email'), timezone: sourceZone(value('Invitee Time Zone')), status: active ? 'active' : 'canceled',
        created_at: created, questions_and_answers: inviteeAnswers(raw, drop), attribution,
      });
    } catch (error) {
      throw new Error(`Calendly CSV record ${index + 2}: ${error instanceof Error ? error.message : 'Invalid meeting.'}`);
    }
  }
  if (meetings.size > importLimits.bookings || durations.size > importLimits.events) {
    throw new Error('Import limit: 100 event types and 500 scheduled events.');
  }

  for (const [event, {name, observed}] of durations) {
    const ranked = [...observed].sort(([left, a], [right, b]) => b - a || left - right);
    const duration = ranked[0]?.[0] ?? 30;
    data.event_types.push({
      uri: event, name, slug: slug(name) || 'calendly-event', duration, color: '#176b5a', active: true, secret: true,
      kind: 'solo', type: 'StandardEventType', pooling_type: null, description_plain: null, custom_questions: [],
      locations: [], duration_options: null,
    });
    loss('event_types', event, 'Event type settings', `Draft based on Event Type Name. Default duration: ${duration} minutes (${ranked.length ? 'most common supported booked duration' : 'Dial default'}). Dial generates the slug and color. Availability, booking link, visibility, location defaults and question settings need owner review.`);
  }
  for (const {event, field, reason} of bookingLosses.values()) loss('scheduled_events', event, field, reason);
  data.scheduled_events = [...meetings.values()];
  return {data, losses, capturedAt: null};
}
