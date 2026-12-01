-- Existing bookings retain the English, 12-hour presentation they had before.
ALTER TABLE bookings ADD COLUMN invitee_language TEXT NOT NULL DEFAULT 'en'
 CHECK(invitee_language IN ('en', 'es'));

ALTER TABLE bookings ADD COLUMN invitee_time_format TEXT NOT NULL DEFAULT '12'
 CHECK(invitee_time_format IN ('12', '24'));
