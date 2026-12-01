-- Existing answers did not record privacy at collection time.
ALTER TABLE booking_answers ADD COLUMN private_at_collection INTEGER
  CHECK (private_at_collection IN (0, 1));
