ALTER TABLE booking_links ADD COLUMN availability_request_id TEXT REFERENCES availability_requests(id) ON DELETE CASCADE;
CREATE INDEX booking_links_request_idx ON booking_links(availability_request_id) WHERE availability_request_id IS NOT NULL;

-- Resolving a request revokes any unclaimed offer. A booking consumes its link before handling the request.
CREATE TRIGGER availability_request_revoke_offers
AFTER UPDATE OF state ON availability_requests
WHEN NEW.state <> 'submitted' AND OLD.state = 'submitted'
BEGIN
  UPDATE booking_links SET revoked_at = NEW.updated_at, updated_at = NEW.updated_at
  WHERE availability_request_id = NEW.id AND revoked_at IS NULL AND consumed_at IS NULL;
END;
