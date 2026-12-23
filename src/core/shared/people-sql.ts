/** Whose calendar a record sits on, as SQL: the added person's id, or NULL for the first person (the host profile).
 * An API host partition without a page address shares the first person's calendar, so it reads as NULL too. */
export const personOfEvent = (event: string) =>
  `(SELECT owner_event.host_id FROM api_event_hosts owner_event JOIN api_hosts owner ON owner.id=owner_event.host_id AND owner.handle IS NOT NULL WHERE owner_event.event_type_id=${event})`;
export const personOfBooking = (booking: string) => `(SELECT owner_booking.host_id FROM booking_people owner_booking WHERE owner_booking.booking_id=${booking})`;

/** An event an API partition took over: it left the first person without joining anyone who has a page. */
export const transferredEvent = (event: string) =>
  `EXISTS (SELECT 1 FROM api_event_hosts moved_event JOIN api_hosts moved_host ON moved_host.id=moved_event.host_id AND moved_host.handle IS NULL WHERE moved_event.event_type_id=${event})`;

/** Every person who has or had a page here, the first person included. */
export const peopleSql = `(SELECT id,handle,name,timezone,created_at,updated_at,NULL AS removed_at,1 AS is_first FROM host_profiles
  UNION ALL SELECT id,handle,name,timezone,created_at,updated_at,removed_at,0 FROM api_hosts WHERE handle IS NOT NULL)`;

/** The one row `p` of peopleSql that an event or booking belongs to. */
export const isPerson = (owner: string) => `CASE WHEN ${owner} IS NULL THEN p.is_first ELSE p.id=${owner} END`;
/** Opens an EXISTS over the current profile `p` of the person whose event `e` is; the caller adds its checks and closes it. */
export const ownerOfEvent = `EXISTS (SELECT 1 FROM ${peopleSql} p WHERE p.removed_at IS NULL AND ${isPerson(personOfEvent("e.id"))}`;

/** Which person a list is for: null is the first person, an id another one, and undefined everybody. */
export type PersonFilter = string | null | undefined;

/** The person an event or a booking belongs to. Absent on a record of the first person. */
export type PersonRef = { id: string; handle: string; name: string };
export type Owned = { person?: PersonRef } | null | undefined;
/** A booking or hold competes only with the calendar of the person it is for. */
export type CalendarOf = { eventId: string | null } | { bookingId: string } | { personId: string | null };
export const calendarOf = (of: CalendarOf) => "personId" in of ? { sql: "?", param: of.personId }
  : "eventId" in of ? { sql: personOfEvent("?"), param: of.eventId } : { sql: personOfBooking("?"), param: of.bookingId };
