-- A host books a time agreed with a client on an event that is open for requests only. These two triggers (0019) refused
-- every booking there, the host's own too. A visitor is still refused, by the statements that claim a time for them.
DROP TRIGGER request_only_booking_insert;
DROP TRIGGER request_only_occurrence_insert;
