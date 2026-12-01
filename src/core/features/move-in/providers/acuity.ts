import { importLimits, type SourceData } from '../calendly-source';
import type { ExternalSource, SourceLoss } from '../external-source';
import { stableId } from '../model';
import { acuityInstant, acuityZone } from './acuity-time';

const base = 'https://acuity.invalid/appointment-export';
const userId = `${base}/account`;
const typeId = (name: string) => `${base}/types/${stableId(name)}`;
const required = ['appointment id', 'type', 'start time', 'end time', 'first name', 'last name', 'email'];
const aliases: Record<string, string> = {
  'appointment type': 'type', 'time zone': 'timezone', 'email address': 'email',
  'client email address': 'email', 'client first name': 'first name', 'client last name': 'last name',
  'start time and date': 'start time', 'end time and date': 'end time',
  'start date and time': 'start time', 'end date and time': 'end time',
  'appointment status': 'status', 'canceled?': 'canceled', 'cancelled?': 'canceled', cancelled: 'canceled',
};
const manualColumns = new Set([
  'calendar', 'phone', 'phone number', 'client phone number', 'appointment price', 'price',
  'paid', 'paid?', 'if the appointment was paid', 'amount paid online',
  'certificate code', 'discount code', 'discount codes', 'discount codes used', 'notes', 'label',
  'scheduled by', 'if the appointment was scheduled by a client or an acuity user', 'date rescheduled',
  'location', 'appointment location',
]);
const structural = new Set([...required, 'timezone', 'date scheduled', 'status', 'canceled']);
type CsvRow = Record<string, string>;

function column(header: string) {
  const key = header.trim().toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}

function appointmentStatus(row: CsvRow) {
  const status = row.status?.toLowerCase();
  const canceled = row.canceled?.toLowerCase();
  if (['no show', 'no-show'].includes(status)) return 'no-show';
  if (['canceled', 'cancelled'].includes(status) || ['yes', 'true', '1'].includes(canceled)) return 'canceled';
  if ((!status || ['confirmed', 'scheduled', 'active'].includes(status)) &&
      (!canceled || ['no', 'false', '0'].includes(canceled))) return 'active';
  return undefined;
}

export function readAcuityAppointments(rows: CsvRow[]): ExternalSource {
  if (!rows.length) throw new Error('The Acuity appointments CSV has no appointments.');
  if (rows.length > importLimits.bookings) throw new Error(`The Acuity appointments CSV exceeds the ${importLimits.bookings}-appointment limit.`);
  const headers = Object.keys(rows[0]).map(header => ({ header, key: column(header) }));
  const keys = new Set(headers.map(({ key }) => key));
  if (keys.has('') || keys.size !== headers.length || required.some(key => !keys.has(key))) {
    throw new Error('Select an Acuity appointments CSV with distinct columns for Appointment ID, Type, Start Time, End Time, First Name, Last Name and Email.');
  }

  const data: SourceData = { user: [], event_types: [], schedules: [], event_availability: [], scheduled_events: [], invitees: [] };
  const losses: SourceLoss[] = [];
  const seen = new Set<string>();
  const types = new Map<string, Map<number, number>>();
  const zones = new Set<string>();
  function loss(resource: SourceLoss['resource'], sourceId: string, field: string, reason: string) {
    losses.push({ resource, sourceId, field, reason });
  }
  loss('user', userId, 'Host assignment', 'Review the host profile and calendar assignment. Appointments use this Dial workspace’s host.');
  loss('user', userId, 'Client list, packages, gift certificates and coupons', 'The appointments CSV has no separate client list or balances. Review them in Acuity.');
  let missingStatus = 0;
  for (const original of rows) {
    const row = Object.fromEntries(headers.map(({ header, key }) => [key, original[header].trim()]));
    if (!row.status && !row.canceled) missingStatus++;
    if (!/^\d{1,32}$/u.test(row['appointment id']) || seen.has(row['appointment id'])) {
      throw new Error('Every Acuity appointment needs a distinct numeric Appointment ID.');
    }
    seen.add(row['appointment id']);
    const appointmentId = row['appointment id'];
    const uri = `${base}/appointments/${appointmentId}`;
    const title = row.type;
    if (!title || title.length > 120) throw new Error('Each Acuity appointment needs a Type of at most 120 characters.');
    const eventType = typeId(title);
    const durations = types.get(title) ?? new Map<number, number>();
    types.set(title, durations);
    const zone = acuityZone(row.timezone ?? '');
    if (zone) zones.add(zone);
    else loss('scheduled_events', uri, 'Time Zone', `Appointment ${appointmentId} has no supported IANA zone. With explicit offsets, Dial records its invitee zone as UTC.`);
    const status = appointmentStatus(row);
    let start = '', end = '', issue = status ? undefined : 'Unknown Acuity appointment status.';
    try {
      start = acuityInstant(row['start time'], zone);
      end = acuityInstant(row['end time'], zone);
    } catch (error) {
      issue ??= error instanceof Error ? error.message : 'Invalid Acuity appointment time.';
    }
    const duration = (Date.parse(end) - Date.parse(start)) / 60_000;
    if (Number.isInteger(duration) && duration >= 5 && duration <= 480) {
      durations.set(duration, (durations.get(duration) ?? 0) + 1);
    }
    let created = '';
    try {
      created = acuityInstant(row['date scheduled'] ?? '', zone);
    } catch {
      loss('scheduled_events', uri, 'Date Scheduled', `Appointment ${appointmentId} has no unambiguous scheduling timestamp. Dial uses the review time if the booking is imported.`);
    }
    const name = [row['first name'], row['last name']].filter(Boolean).join(' ');
    if (!name) issue ??= 'Missing Acuity client name.';
    const answers: SourceData['invitees'][number]['questions_and_answers'] = [];
    for (const { header, key } of headers) {
      const answer = original[header];
      if (!answer || structural.has(key)) continue;
      if (manualColumns.has(key)) {
        loss('scheduled_events', uri, header, `Review this field for appointment ${appointmentId} in Acuity. Its value stays in the source file.`);
      } else if (answer.length > 4000 || answers.length === 25) {
        loss('invitees', `${uri}/invitee`, header, `Appointment ${appointmentId} exceeds Dial’s limit of 4,000 characters per answer or 25 answers per booking.`);
      } else {
        answers.push({ question: header.trim(), answer, position: answers.length });
      }
    }
    data.scheduled_events.push({
      uri, event_type: eventType, name: title, status: status ?? 'unknown', start_time: start, end_time: end,
      created_at: created, location: {}, acuity_import_issue: issue,
      invitees_counter: { active: status === 'active' ? 1 : 0, total: 1, limit: 1 },
      event_memberships: [{ user: userId }], event_guests: [],
    });
    data.invitees.push({
      uri: `${uri}/invitee`, event: uri, name, email: row.email, timezone: zone ?? 'UTC',
      status: status ?? 'unknown', created_at: created, questions_and_answers: answers,
    });
  }
  if (missingStatus) {
    loss('user', userId, 'Cancellation status', `Rows without a cancellation status: ${missingStatus}. Dial treats those rows as scheduled. If your export included canceled appointments, export again with “Include canceled appointments” turned off before applying.`);
  }
  const sourceZone = zones.size === 1 ? [...zones][0] : 'UTC';
  data.user.push({ uri: userId, name: 'Acuity Scheduling CSV', slug: 'acuity-csv', timezone: sourceZone });
  for (const [name, durations] of types) {
    const uri = typeId(name);
    const [duration = 0] = [...durations].sort(([a, aCount], [b, bCount]) => bCount - aCount || a - b).map(([minutes]) => minutes);
    const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/gu, '-').slice(0, 80).replace(/^-|-$/gu, '');
    data.event_types.push({
      uri, name, slug: slug || 'acuity-appointment', duration, color: '#176b5a', active: true, secret: true,
      kind: 'solo', type: 'StandardEventType', pooling_type: null, description_plain: '', custom_questions: [],
      locations: [], duration_options: null,
    });
    if (durations.size > 1) loss('event_types', uri, 'Appointment type duration', `CSV lengths differ. Review the draft’s ${duration}-minute default. Bookings keep their own lengths.`);
    loss('event_types', uri, 'Intake form setup', 'Saved answers can travel with bookings. Recreate the form questions and required settings before publishing.');
    loss('event_types', uri, 'Location, padding and price settings', 'Configure these on the draft. Imported bookings retain their original time and need a location review.');
  }
  return { data, losses, capturedAt: null, provider: 'acuity' };
}
