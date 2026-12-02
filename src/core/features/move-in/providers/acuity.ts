import { z } from 'zod';
import { sha256 } from '../../../../../modules/import-kit/src/provenance/identity.ts';
import { foldEmail } from '../../erasure';
import type { ExternalSource } from '../external-source';
import type { Accounting, Choices } from '../model';
import type { SourceData } from '../source';
import { acuityInstant, acuityZone } from './acuity-time';

const base = 'https://acuity.invalid/csv-export';
const key = (header: string) => header.trim().toLowerCase().replace(/[?_-]/gu, ' ').replace(/\s+/gu, ' ').trim();
const columns = {
  start: ['start time', 'start time and date'], end: ['end time', 'end time and date'], zone: ['time zone', 'timezone'],
  first: ['first name', 'client first name'], last: ['last name', 'client last name'], name: ['name', 'client name'],
  email: ['email', 'email address', 'client email', 'client email address'], phone: ['phone', 'phone number', 'client phone', 'client phone number'],
  type: ['type', 'appointment type'], calendar: ['calendar'], created: ['date scheduled'], id: ['appointment id'],
  notes: ['notes', 'client notes', 'notes on the client file'], age: ['days since last appointment'], status: ['status', 'appointment status'],
  cancelled: ['canceled', 'cancelled'], noShow: ['no show'],
  price: ['appointment price', 'price'], paid: ['paid', 'if the appointment was paid'], amount: ['amount paid online'],
  discount: ['certificate code', 'discount code', 'discount codes', 'discount codes used'], label: ['label'],
  scheduledBy: ['scheduled by', 'if the appointment was scheduled by a client or an acuity user'], rescheduled: ['date rescheduled'],
} as const;
type Column = keyof typeof columns;
type Table = {name: string; headers: string[]; records: Record<string, string>[]};
export type AcuityClient = {id: string; rowId: string; file: string; email: string; name: string; phone: string; notes: string; original: Record<string,string>; unmapped: string[]};
export type AcuitySource = {clients: AcuityClient[]; reports: {id: string; file: string; items: Accounting[]}[]; origins: Map<string, string>; appointmentFiles: boolean};
const appointmentColumns = ['start','end','first','last','email','type','calendar','created','id'] as const;
const emailSchema = z.email().max(320);
export const validAcuityEmail = (email: string) => emailSchema.safeParse(email).success;
const joinName = (first: string, last: string) => [first, last].filter(Boolean).join(' ');

function headerMap(headers: string[]) {
  const mapped = new Map<Column, string>();
  for (const header of headers) {
    const normalized = key(header);
    const field = (Object.keys(columns) as Column[]).find(candidate => (columns[candidate] as readonly string[]).includes(normalized));
    if (!field) continue;
    if (mapped.has(field)) throw new Error(`Acuity CSV contains two columns for ${columns[field][0]}.`);
    mapped.set(field, header);
  }
  return mapped;
}

function appointmentState(status: string, cancelled: string, noShow: string, confirmedOnly: boolean, explicitCancellation: boolean) {
  const flag = (value: string) => ['yes', 'true', '1', 'x'].includes(key(value));
  if (flag(noShow) || key(status)==='no show') return 'no-show';
  if (flag(cancelled) || ['canceled','cancelled'].includes(key(status)) || ['canceled','cancelled'].includes(key(cancelled))) return 'canceled';
  if ((noShow && !['no','false','0'].includes(key(noShow))) || (cancelled && !['no','false','0'].includes(key(cancelled)))) throw new Error('The cancellation or no-show flag was not recognized.');
  if (['scheduled','confirmed','active','completed'].includes(key(status)) || (!status && (confirmedOnly || explicitCancellation))) return 'active';
  throw new Error('Appointment status is unknown. For an export without a cancellation column, confirm that canceled appointments were excluded.');
}

export function readAcuityCsv(tables: Table[], choices: Choices, hostZone?: string): ExternalSource & { acuity: AcuitySource } {
  const data: SourceData = { user: [{uri: `${base}/account`, name: 'Acuity Scheduling CSV', slug: 'acuity-csv', timezone: hostZone ?? choices.zone ?? 'UTC'}],
    event_types: [], schedules: [], event_availability: [], scheduled_events: [], invitees: [] };
  const result: ExternalSource & {acuity: AcuitySource} = {data, losses: [], capturedAt: null, acuity: {clients: [], reports: [], origins: new Map(), appointmentFiles: false}};
  const {acuity, losses} = result;
  const seenBookings = new Set<string>(), calendars = new Set<string>();
  const drafts = new Map<string, SourceData['event_types'][number]>();

  for (const {name: file, headers, records} of [...tables].sort((a,b)=>a.name.localeCompare(b.name))) {
    const mapped = headerMap(headers);
    const appointments = appointmentColumns.every(field => mapped.has(field));
    const clients = !appointments && mapped.has('email') && mapped.has('age') && (mapped.has('name') || mapped.has('first') && mapped.has('last'));
    if (!appointments && !clients) throw new Error(`Unrecognized Acuity CSV columns in ${file}. Choose an English appointment or client export downloaded from Acuity.`);
    acuity.appointmentFiles ||= appointments;
    const knownHeaders = new Set(mapped.values());
    const clientFields = new Set((['name','first','last','email','phone','notes'] as const).map(field=>mapped.get(field)));
    for (const [index, row] of records.entries()) {
      const get = (field: Column) => row[mapped.get(field) ?? ''] ?? '';
      const rowId = `${base}/rows/${encodeURIComponent(file)}/${index + 2}`;
      const name = get('name') || joinName(get('first'), get('last'));
      const email = get('email').trim();
      if (clients) {
        const id = validAcuityEmail(email) ? `${base}/clients/${sha256(foldEmail(email))}` : rowId;
        acuity.clients.push({id, rowId, file, email, name, phone: get('phone'), notes: get('notes'), original: row, unmapped: headers.filter(header=>row[header] && !clientFields.has(header))});
        continue;
      }

      const calendar = get('calendar'), type = get('type'), appointmentId = get('id').trim();
      const id = /^\d{1,30}$/u.test(appointmentId) ? `${base}/appointments/${appointmentId}` : rowId;
      if (calendar && !calendars.has(calendar)) {
        calendars.add(calendar);
        const calendarId = `${base}/calendars/${sha256(calendar)}`;
        acuity.reports.push({id: calendarId, file, items:[{kind:'calendars', sourceId:calendarId, name:calendar, outcome:'skipped', reason:'The CSV provides a calendar name only. No host, login, or availability can be reconstructed.'}]});
      }
      const duplicate = seenBookings.has(id);
      seenBookings.add(id);
      let start = '', end = '', created = '', zone = '', status = 'active', reason = '';
      try {
        if (duplicate) throw new Error('Duplicate Acuity appointment ID. The first occurrence is reviewed.');
        if (id === rowId) throw new Error('The appointment ID is missing or invalid.');
        const suppliedZone = get('zone').trim() || choices.zone || hostZone;
        if (!suppliedZone) throw new Error('Choose the Acuity export time zone before importing its appointments.');
        zone = acuityZone(suppliedZone);
        status = appointmentState(get('status'), get('cancelled'), get('noShow'), choices.acuityConfirmedOnly === true, mapped.has('cancelled'));
        start = acuityInstant(get('start'), zone);
        end = acuityInstant(get('end'), zone);
        created = acuityInstant(get('created'), zone);
        if (!type || type.length > 120) throw new Error('The Acuity appointment type is missing or exceeds 120 characters.');
        if (!name.trim() || name.length > 160 || !validAcuityEmail(email)) throw new Error('Dial requires an invitee name and a valid email address.');
        const duration = (Date.parse(end) - Date.parse(start)) / 60000;
        if (!Number.isInteger(duration) || duration < 5 || duration > 480) throw new Error('Booking duration must be 5–480 minutes.');

        const eventId = `${base}/types/${sha256(type)}`;
        if (!drafts.has(eventId)) {
          const slug = type.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
          const draft = {uri:eventId, name:type, slug:`${slug.slice(0, 61).replace(/-$/u, '') || 'acuity'}-${sha256(type).slice(0, 10)}`, duration, color:'#536174',
            active:false, secret:true, kind:'solo', type:'StandardEventType', pooling_type:null, description_plain:null, custom_questions:[], locations:[], duration_options:null};
          drafts.set(eventId, draft);
          data.event_types.push(draft);
          acuity.origins.set(`event_types:${eventId}`, file);
        }
        const draft = drafts.get(eventId)!;
        if (duration !== draft.duration) losses.push({resource:'scheduled_events',sourceId:id,field:'Appointment type duration',reason:'The booking retains its actual length. The draft event type uses the first appointment length because the CSV has no service definition.'});
      } catch (error) {
        reason = error instanceof Error ? error.message : 'Invalid Acuity appointment.';
      }
      // Keep each row, including failures, in booking custody so person erasure also
      // reaches its retained source and originals. Duplicate rows get their own IDs.
      const uri = duplicate ? rowId : id;
      const answers: SourceData['invitees'][number]['questions_and_answers'] = [];
      for (const [header, value] of Object.entries(row)) {
        if (!value.trim() || knownHeaders.has(header)) continue;
        if (/https?:\/\//iu.test(value) && (/file|upload|attachment|document/iu.test(header) || /acuityscheduling\.com\//iu.test(value))) {
          losses.push({resource:'scheduled_events',sourceId:uri,field:`Intake column ${headers.indexOf(header) + 1}`,reason:'The source attachment or private Acuity link was not downloaded or exposed in Dial.'});
        } else if (header.length > 240 || value.length > 4000) {
          losses.push({resource:'scheduled_events',sourceId:uri,field:`Intake column ${headers.indexOf(header) + 1}`,reason:'The intake label or answer exceeds Dial’s length limit.'});
        } else {
          answers.push({question:header,answer:value,position:answers.length});
        }
      }
      const unsupported: Partial<Record<Column,string>> = {
        phone:'Acuity’s per-appointment phone is not a Dial booking field. Import the client CSV to preserve client phone numbers.',
        price:'A historical price in a CSV does not create a Dial payment.',
        paid:'Acuity’s paid flag cannot be represented as a settled Dial payment without its processor record.',
        amount:'Online totals are not transferable processor transactions.',
        discount:'Acuity certificate and discount codes cannot be redeemed in Dial.',
        notes:'Private appointment notes are not intake answers and are not shown to invitees.',
        label:'Acuity appointment labels have no matching Dial booking field.',
        scheduledBy:'Acuity’s scheduler identity is not a Dial operator.',
        rescheduled:'The CSV does not contain previous occurrences needed to reconstruct reschedule history.',
      };
      for (const field of Object.keys(unsupported) as Column[]) if (get(field).trim()) {
        losses.push({resource:'scheduled_events',sourceId:uri,field:mapped.get(field)!,reason:unsupported[field]!});
      }
      if (status==='no-show') losses.push({resource:'scheduled_events',sourceId:uri,field:'No-show actor and time',reason:'The CSV does not supply the original actor or timestamp. Dial records who imported the mark and the reviewed import time.'});
      if (!calendar && start) losses.push({resource:'scheduled_events',sourceId:uri,field:'Calendar',reason:'The row has no calendar name. Acuity leaves this field empty for a deleted calendar.'});
      if (!get('zone').trim() && zone) losses.push({resource:'scheduled_events',sourceId:uri,field:'Time zone',reason:`The CSV has no row time zone. Read the wall time in ${zone}.`});
      data.scheduled_events.push({uri,event_type:`${base}/types/${sha256(type)}`,name:type.slice(0,120),status,start_time:start,end_time:end,created_at:created,location:{},invitees_counter:{active:1,total:1,limit:1},event_memberships:[],event_guests:[],
        acuity:{reason,calendar}});
      data.invitees.push({uri:`${uri}/invitee`,event:uri,name:name.slice(0,4000),email,timezone:zone || null,status:'active',created_at:created,questions_and_answers:answers,acuityErasureUri:validAcuityEmail(email)?`${id}/person/${sha256(foldEmail(email))}`:undefined,acuityRow:row});
      acuity.origins.set(`scheduled_events:${uri}`, file);
    }
  }
  return result;
}
