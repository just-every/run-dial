import { calendarFreeHostId, instant } from './fixture.mjs';

export const poolEventId = 'zz-archive-round-robin';
export const poolBookingId = 'zz-archive-round-robin-booking';

export function addRoundRobinBooking(db) {
  const assigned = '01K6Z21FDK9C9E2RVFQDBCGD56';
  const scheduleId = '01K6Z21FDK9C9E2RVFQDBCGD57';
  const occurrenceId = 'zz-archive-round-robin-occurrence';
  const end = '2026-10-07T00:30:00.000Z';
  const pool = { mode: 'equal_distribution', hosts: [
    { hostId: calendarFreeHostId, priority: 'low', weight: 1 },
    { hostId: assigned, priority: 'high', weight: 2 },
  ] };
  db.prepare(`INSERT INTO availability_schedules(id,name,windows_json,created_at,updated_at)
    VALUES (?,'Bailey hours','[{"weekday":3,"startMinute":540,"endMinute":660}]',?,?)`).run(scheduleId, instant, instant);
  db.prepare(`INSERT INTO calendar_free_hosts(id,handle,name,title,biography,timezone,schedule_id,created_at,updated_at)
    VALUES (?,'archive-bailey','Bailey','Advisor','Archive fixture','Australia/Brisbane',?,?,?)`).run(assigned, scheduleId, instant, instant);
  db.prepare(`INSERT INTO event_types(id,status,slug,title,description,duration_minutes,duration_options_json,color,location_type,
    location_label,location_value,alternative_requests_enabled,calendar_free_host_id,round_robin_json,round_robin_sequence,created_at,updated_at)
    VALUES (?,'published','archive-pool','Pool','Round-robin archive fixture',30,'[30,60]','#176b5a','fixed_link',
    'Video call','https://meet.example.test/pool',0,?,?,1,?,?)`).run(poolEventId, calendarFreeHostId, JSON.stringify(pool), instant, instant);
  db.prepare(`INSERT INTO bookings(id,event_type_id,event_slug,event_title,duration_minutes,location_type,location_label,location_value,
    invitee_name,invitee_email,host_timezone,invitee_timezone,state,ical_uid,calendar_required,calendar_state,meeting_state,
    current_occurrence_id,calendar_free_host_id,round_robin_public_host_id,created_at,updated_at)
    VALUES (?,?,'archive-pool','Pool',30,'fixed_link','Video call','https://meet.example.test/pool',
    'Pool Invitee','pool-invitee@example.test','Australia/Brisbane','UTC','confirmed','dial-pool@dial',0,'pending','not_required',?,?,?,?,?)`)
    .run(poolBookingId, poolEventId, occurrenceId, assigned, calendarFreeHostId, instant, instant);
  db.prepare(`INSERT INTO booking_occurrences(id,booking_id,sequence,start_at,end_at,occupied_start_at,occupied_end_at,host_date,state,is_current,created_at)
    VALUES (?,?,0,?,?,?,?,'2026-10-07','current',1,?)`).run(occurrenceId, poolBookingId, instant, end, instant, end, instant);
}
