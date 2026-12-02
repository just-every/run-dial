import { wallClockInstants } from '../../availability';
import { hostDateSchema } from '../../../shared/scheduling';

export function acuityZone(value: string) {
  try {
    const zone = new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
    if (!zone || /^[+-]/u.test(zone)) throw new Error();
    return zone;
  } catch {
    throw new Error('The Acuity time zone is not a recognized IANA zone.');
  }
}

export function acuityInstant(value: string, zone: string) {
  const text = value.trim();
  const parts = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM|Z|[+-]\d{2}:?\d{2}))?$/iu.exec(text);
  if (!parts) throw new Error('The Acuity date and time could not be read.');
  const [, year, month, day, usMonth, usDay, usYear, hour, minute, second = '00', suffix = ''] = parts;
  const date = `${year ?? usYear}-${(month ?? usMonth).padStart(2, '0')}-${(day ?? usDay).padStart(2, '0')}`;
  const meridian = suffix.toUpperCase();
  const usesClock = meridian === 'AM' || meridian === 'PM';
  let hours = Number(hour);
  if (!hostDateSchema.safeParse(date).success || Number(minute) > 59 || Number(second) > 59
    || (usesClock ? hours < 1 || hours > 12 : hours > 23)) {
    throw new Error('The Acuity date and time is outside the calendar.');
  }
  if (usesClock) hours = hours % 12 + (meridian === 'PM' ? 12 : 0);
  if (suffix && !usesClock) {
    const instant = new Date(`${date}T${String(hours).padStart(2, '0')}:${minute}:${second}${meridian}`);
    if (Number.isFinite(instant.getTime())) return instant.toISOString();
    throw new Error('The Acuity timestamp offset is invalid.');
  }
  const candidates = wallClockInstants(date, hours * 60 + Number(minute), zone);
  if (candidates.length !== 1) throw new Error('The Acuity wall time is ambiguous or does not exist in its time zone. An explicit UTC offset is required.');
  return new Date(candidates[0].getTime() + Number(second) * 1000).toISOString();
}
