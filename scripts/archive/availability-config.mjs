const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const timeZones = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
const hostId = value => typeof value === 'string' && /^[0-9A-Z]{26}$/.test(value);
function validateWeeklyWindows(windows, maximum) {
  if (!Array.isArray(windows) || windows.length > maximum || windows.some(window => !window || !Number.isInteger(window.weekday) || window.weekday < 0 || window.weekday > 6 || !Number.isInteger(window.startMinute) || !Number.isInteger(window.endMinute) || window.startMinute < 0 || window.endMinute > 1440 || window.startMinute >= window.endMinute)) throw new Error('archive-invalid-availability-schedule');
  for (let day = 0; day < 7; day++) {
    const ordered = windows.filter(window => window.weekday === day).sort((left, right) => left.startMinute - right.startMinute);
    if (ordered.some((window, index) => index > 0 && ordered[index - 1].endMinute > window.startMinute)) throw new Error('archive-overlapping-schedule');
  }
}
export function validateAvailabilityConfig(name, row) {
  if (name === 'booking_links' && row.offered_slots_json !== null) {
    const slots = JSON.parse(row.offered_slots_json);
    const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    if (!Array.isArray(slots) || !slots.length || slots.length > 12 || new Set(slots.map(s => s.startAt)).size !== slots.length || slots.some(s => !s || !['startAt','endAt','occupiedStartAt','occupiedEndAt'].every(k => instant(s[k])) || s.startAt >= s.endAt || s.occupiedStartAt > s.startAt || s.occupiedEndAt < s.endAt) || row.kind !== 'single_use' || row.hold_until !== null && (!instant(row.hold_until) || row.hold_until > row.expires_at)) throw new Error('archive-invalid-offered-times');
  }
  if (name === 'collective_hosts') {
    if (!hostId(row.id) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 120 || !timeZones.has(row.timezone)) throw new Error('archive-invalid-collective-host');
    validateWeeklyWindows(JSON.parse(row.windows_json), 28);
  }
  if (name === 'collective_events') {
    const required = JSON.parse(row.required_hosts_json), optional = JSON.parse(row.optional_hosts_json);
    if (!Array.isArray(required) || !required.length || !Array.isArray(optional)) throw new Error('archive-invalid-collective-event');
    const hosts = [...required, ...optional];
    if (hosts.length > 10 || hosts.some(id => !hostId(id)) || new Set(hosts).size !== hosts.length || !Number.isInteger(row.minimum_optional) || row.minimum_optional < 0 || row.minimum_optional > optional.length || required.length + row.minimum_optional < 2) throw new Error('archive-invalid-collective-event');
  }
  if (name === 'availability_schedules') {
    const windows = JSON.parse(row.windows_json), reopened = JSON.parse(row.reopened_holidays_json), off = JSON.parse(row.time_off_json);
    if (typeof row.name !== 'string' || !row.name.trim() || row.name.length > 120 || ![0, 1].includes(row.block_us_holidays) || ![0, 1].includes(row.is_default)) throw new Error('archive-invalid-availability-schedule');
    validateWeeklyWindows(windows, 1000);
    if (!Array.isArray(reopened) || reopened.length > 1000 || reopened.some(value => !date(value)) || !Array.isArray(off) || off.length > 100 || off.some(range => !range || !date(range.startDate) || !date(range.endDate) || range.startDate > range.endDate)) throw new Error('archive-invalid-schedule-closures');
  }
  if (name === 'booking_limit_policies') {
    const limits = JSON.parse(row.limits_json), keys = ['dayCount', 'weekCount', 'monthCount', 'dayMinutes', 'weekMinutes', 'monthMinutes', 'inviteeGapMinutes'];
    if (!limits || typeof limits !== 'object' || JSON.stringify(Object.keys(limits).sort()) !== JSON.stringify([...keys].sort()) || keys.some(key => !(key !== 'inviteeGapMinutes' && limits[key] === null) && (!Number.isSafeInteger(limits[key]) || limits[key] < 0)) || !(row.scope === 'host' || typeof row.scope === 'string' && row.scope.length === 26)) throw new Error('archive-invalid-booking-limits');
  }
}

// One schedule is yours (is_default), so an archive with two is refused before anything is written.
export function validateYourHours(tables) {
  if ((tables.find(table => table.name === 'availability_schedules')?.rows ?? []).filter(row => row.is_default === 1).length > 1) throw new Error('archive-multiple-your-hours');
}

export function validateAvailabilityReferences(db) {
  if (db.prepare(`SELECT 1 FROM collective_events event
    WHERE EXISTS (SELECT 1 FROM json_each(event.required_hosts_json) required LEFT JOIN collective_hosts host ON host.id = required.value WHERE host.id IS NULL)
       OR EXISTS (SELECT 1 FROM json_each(event.optional_hosts_json) optional LEFT JOIN collective_hosts host ON host.id = optional.value WHERE host.id IS NULL)
    LIMIT 1`).get()) throw new Error('archive-orphaned-collective-host');

  if (db.prepare("SELECT scope FROM booking_limit_policies WHERE scope<>'host' AND NOT EXISTS (SELECT 1 FROM event_types WHERE id=scope)").get()) throw new Error('archive-orphaned-booking-limits');
  const order = windows => windows.map(({ weekday, startMinute, endMinute }) => [weekday, startMinute, endMinute]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const binding of db.prepare('SELECT b.event_type_id,s.windows_json FROM event_schedule_bindings b JOIN availability_schedules s ON s.id=b.schedule_id').all()) {
    const stored = db.prepare('SELECT weekday,start_minute AS startMinute,end_minute AS endMinute FROM recurring_availability_windows WHERE event_type_id=?').all(binding.event_type_id);
    if (JSON.stringify(order(stored)) !== JSON.stringify(order(JSON.parse(binding.windows_json)))) throw new Error('archive-inconsistent-schedule-binding');
  }
}
