-- A client may have no email address. The booking then holds a reference of their own, no-email:<id>, where the address
-- would stand. It is nobody's address: no mail or reminder to one is ever queued, whichever version writes it.
CREATE TRIGGER no_address_no_mail BEFORE INSERT ON delivery_outbox
WHEN NEW.kind IN ('mail_send', 'reminder')
  AND substr(lower(trim(COALESCE(json_extract(NEW.payload_json, '$.wireMail.to'), json_extract(NEW.payload_json, '$.to'), ''))), 1, 9) = 'no-email:'
BEGIN SELECT RAISE(IGNORE); END;

-- When a client asked for no reminders. Confirmations, changes and cancellations still go: this is no stop of letters
-- (letter_stops) and no blocked address (blocked_address_rules). A reminder queued while it is set is set aside.
ALTER TABLE client_profiles ADD COLUMN reminders_off_at TEXT;
CREATE TRIGGER client_reminders_off AFTER INSERT ON delivery_outbox
WHEN NEW.kind = 'reminder' AND NEW.state = 'pending' AND json_extract(NEW.payload_json, '$.recipientRole') = 'invitee'
  AND EXISTS (SELECT 1 FROM bookings b JOIN client_aliases a ON a.email = b.invitee_email_folded
    JOIN client_profiles c ON c.id = a.client_id WHERE b.id = NEW.booking_id AND c.reminders_off_at IS NOT NULL)
BEGIN
  UPDATE delivery_outbox SET state = 'failed', last_error_code = 'reminders_off' WHERE id = NEW.id;
END;
