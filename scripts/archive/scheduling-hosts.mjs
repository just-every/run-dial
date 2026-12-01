import { roundRobinSchema } from '../../src/core/features/teams/round-robin-settings.ts';

export function validateSchedulingHosts(tables) {
  const rows = name => tables.find(table => table.name === name).rows;
  const hosts = new Map(rows('calendar_free_hosts').map(host => [host.id, host]));
  const handles = new Set(rows('host_profiles').map(host => host.handle));
  const events = new Map(rows('event_types').map(event => [event.id, event]));
  const primaryHours = rows('availability_schedules').find(schedule => schedule.is_default === 1)?.id;
  const ownerBySchedule = new Map();
  for (const host of hosts.values()) {
    if (handles.has(host.handle) || host.schedule_id === primaryHours) throw Error('archive-invalid-scheduling-host');
    handles.add(host.handle);
    ownerBySchedule.set(host.schedule_id, host.id);
  }
  for (const event of events.values()) {
    if (event.calendar_free_host_id !== null && !hosts.has(event.calendar_free_host_id)) throw Error('archive-invalid-scheduling-host');
    if (event.round_robin_json === null) continue;
    const pool = roundRobinSchema.safeParse(JSON.parse(event.round_robin_json));
    if (!event.calendar_free_host_id || !pool.success || pool.data.hosts.some(host => !hosts.has(host.hostId))) throw Error('archive-invalid-round-robin');
  }
  for (const binding of rows('event_schedule_bindings')) {
    if ((ownerBySchedule.get(binding.schedule_id) ?? null) !== events.get(binding.event_type_id)?.calendar_free_host_id) throw Error('archive-invalid-schedule-host');
  }
  for (const booking of rows('bookings')) {
    if (booking.calendar_free_host_id !== null && !hosts.has(booking.calendar_free_host_id)) throw Error('archive-invalid-scheduling-host');
    const publicHost = booking.round_robin_public_host_id;
    if (publicHost === null) continue;
    const event = events.get(booking.event_type_id);
    if (!hosts.has(publicHost) || !booking.calendar_free_host_id || (event && event.calendar_free_host_id !== publicHost)) throw Error('archive-invalid-round-robin');
  }
}
