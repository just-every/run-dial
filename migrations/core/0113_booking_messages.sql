-- The message, call note or other request that led to a booking or change, as the
-- tool that holds it names it: {"reference": text, "link": https URL, optional}.
-- NULL where nobody named one. No text of the message is kept here.
ALTER TABLE booking_history ADD COLUMN message_json TEXT CHECK (message_json IS NULL OR (
  json_valid(message_json) AND json_type(message_json, '$.reference') IS 'text'
  AND (json_type(message_json, '$.link') IS NULL OR json_extract(message_json, '$.link') LIKE 'https://%')));
CREATE INDEX booking_history_message_idx ON booking_history(json_extract(message_json, '$.reference')) WHERE message_json IS NOT NULL;
