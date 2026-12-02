-- Imported creation history is provenance. Subsequent native booking actions still publish.
DROP TRIGGER webhook_booking_history;

CREATE TRIGGER webhook_booking_history AFTER INSERT ON booking_history WHEN NEW.action IN ('created','rescheduled','cancelled','calendar_cancelled','attendance_marked') BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.id,CASE NEW.action WHEN 'created' THEN 'booking.created.v1' WHEN 'rescheduled' THEN 'booking.rescheduled.v1' WHEN 'attendance_marked' THEN CASE WHEN (SELECT status FROM booking_attendance WHERE booking_id=NEW.booking_id)='no_show' THEN 'booking.no-show.v1' ELSE 'booking.attendance.v1' END ELSE 'booking.canceled.v1' END,b.id,
 json_object('id',NEW.id,'type',CASE NEW.action WHEN 'created' THEN 'booking.created.v1' WHEN 'rescheduled' THEN 'booking.rescheduled.v1' WHEN 'attendance_marked' THEN CASE WHEN (SELECT status FROM booking_attendance WHERE booking_id=NEW.booking_id)='no_show' THEN 'booking.no-show.v1' ELSE 'booking.attendance.v1' END ELSE 'booking.canceled.v1' END,'occurredAt',NEW.created_at,'data',json(json_object('bookingId',b.id,'eventTypeId',b.event_type_id,'state',b.state,'sequence',o.sequence,'startAt',o.start_at,'endAt',o.end_at,'durationMinutes',b.duration_minutes,'attribution',json(b.attribution_json)))),
 NEW.created_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.created_at,'+24 hours'),NEW.created_at,NEW.created_at
 FROM webhook_subscriptions s JOIN bookings b ON b.id=NEW.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value=CASE NEW.action WHEN 'created' THEN 'booking.created.v1' WHEN 'rescheduled' THEN 'booking.rescheduled.v1' WHEN 'attendance_marked' THEN CASE WHEN (SELECT status FROM booking_attendance WHERE booking_id=NEW.booking_id)='no_show' THEN 'booking.no-show.v1' ELSE 'booking.attendance.v1' END ELSE 'booking.canceled.v1' END)
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=COALESCE((SELECT host_id FROM api_event_hosts WHERE event_type_id=b.event_type_id),(SELECT id FROM host_profiles WHERE singleton_key='default'))) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=b.event_type_id))))
 AND (NEW.action<>'created' OR b.imported=0)
 AND (NOT EXISTS(SELECT 1 FROM person_erasure_locks l WHERE l.email=b.invitee_email_folded));
END;
