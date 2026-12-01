/** NULL identifies the primary host, including on events and bookings that predate independent hosts. */
export type SchedulingHost = { calendarFreeHostId?: string | null };

export function sameSchedulingHost(first: SchedulingHost, second: SchedulingHost) {
  return (first.calendarFreeHostId ?? null) === (second.calendarFreeHostId ?? null);
}

/** SQL expression for host ownership of a hold projected from its event. */
export function eventHostSql(eventId: string) {
  return `(SELECT calendar_free_host_id FROM event_types WHERE id = ${eventId})`;
}
