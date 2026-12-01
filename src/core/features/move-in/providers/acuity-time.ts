import { wallClockInstants } from '../../availability';
import { validZone } from '../model';

export function acuityZone(value: string) {
  if (validZone(value)) return value;
  if (/^(?:UTC|GMT)$/iu.test(value)) return 'UTC';
  if (!value.includes('/')) return undefined;
  try {
    const canonical = new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
    return validZone(canonical) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

/** Acuity exports US or ISO dates with either wall time or an explicit offset. */
export function acuityInstant(value: string, zone: string | undefined) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](.+)$/u.exec(value);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(.+)$/u.exec(value);
  const match = iso ?? us;
  if (!match) throw new Error('Use a date and time from the Acuity export.');
  const date = iso ? `${match[1]}-${match[2]}-${match[3]}` :
    `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
  const parsedDate = new Date(`${date}T00:00:00Z`);
  const clock = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d)(\.\d{1,3})?)?\s*(AM|PM)?\s*(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/iu.exec(match[4]);
  if (!clock || !Number.isFinite(+parsedDate) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('Use a valid date and time from the Acuity export.');
  }
  let hour = Number(clock[1]);
  const [, , minute, second = '00', fraction = '', meridiem, offset] = clock;
  if (meridiem) {
    if (hour < 1 || hour > 12) throw new Error('Use a valid AM or PM time.');
    hour = hour % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0);
  }
  if (hour > 23) throw new Error('Use a valid hour.');
  if (offset) {
    return new Date(`${date}T${String(hour).padStart(2, '0')}:${minute}:${second}${fraction}${offset.toUpperCase()}`).toISOString();
  }
  if (!zone) throw new Error('A local time needs a valid Acuity time zone.');
  const instants = wallClockInstants(date, hour * 60 + Number(minute), zone);
  if (instants.length !== 1) throw new Error('This local time needs an explicit offset because of a daylight-saving transition.');
  return new Date(+instants[0] + 1_000 * (Number(second) + Number(fraction))).toISOString();
}
