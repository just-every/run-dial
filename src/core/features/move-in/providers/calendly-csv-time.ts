import { wallClockInstants } from '../../availability/timezone';
import { hostDateSchema } from '../../../shared/scheduling';

const timestamp = /^(?<date>\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})[ T](?<hour>\d{1,2}):(?<minute>[0-5]\d)(?::(?<second>[0-5]\d)(?<fraction>\.\d{1,3})?)?(?:\s*(?<period>AM|PM))?(?:\s*(?<offset>Z|UTC|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/iu;

export function calendlyCsvInstant(value: string, zone?: string): string {
  const parts = timestamp.exec(value)?.groups;
  if (!parts) throw new Error('The date and time format is unsupported.');
  const [month, day, year] = parts.date.split('/');
  const date = year ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : parts.date;
  let hour = Number(parts.hour);
  if (!hostDateSchema.safeParse(date).success || (parts.period ? hour < 1 || hour > 12 : hour > 23)) {
    throw new Error('The date or time is invalid.');
  }
  if (parts.period) hour = hour % 12 + (parts.period.toUpperCase() === 'PM' ? 12 : 0);
  const second = parts.second ?? '00', fraction = parts.fraction ?? '';
  if (parts.offset) {
    const offset = parts.offset.toUpperCase().replace('UTC', 'Z');
    return new Date(`${date}T${String(hour).padStart(2, '0')}:${parts.minute}:${second}${fraction}${offset}`).toISOString();
  }
  if (!zone) throw new Error('Choose the Calendly CSV time zone for dates without an offset.');
  const instants = wallClockInstants(date, hour * 60 + Number(parts.minute), zone);
  if (instants.length !== 1) {
    throw new Error('This local time is ambiguous or nonexistent. Use a Calendly saved API capture for this meeting.');
  }
  return new Date(instants[0].getTime() + Number(second + fraction) * 1000).toISOString();
}
