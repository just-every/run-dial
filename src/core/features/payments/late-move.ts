/** Whether the client moved this booking themselves after its free cancellation window had closed. A time they picked
 * because the host asked for a new one does not count. `booking` and `hours` are SQL for the booking and its window. */
export const movedAfterWindow = (booking: string, hours: string) => `EXISTS(SELECT 1 FROM booking_history moved WHERE moved.booking_id=${booking} AND moved.action='rescheduled' AND moved.actor_type='invitee'
  AND (julianday(moved.previous_start_at)-julianday(moved.created_at))*24<${hours}
  AND NOT EXISTS(SELECT 1 FROM booking_request_history asked WHERE asked.booking_id=moved.booking_id AND asked.occurrence_id=moved.occurrence_id AND asked.action='reschedule_request_picked'))`;
