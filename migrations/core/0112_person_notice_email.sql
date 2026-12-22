-- Where Dial emails an added person about their own bookings. The first person hears as an operator.
ALTER TABLE api_hosts ADD COLUMN notice_email TEXT;

-- The admission of 0015, with one more recipient: an added person has no sign-in, so mail that carries
-- personAccess stands on the address recorded for them instead of on an operator's access.
DROP TRIGGER operator_notification_admission;
CREATE TRIGGER operator_notification_admission AFTER INSERT ON delivery_outbox
WHEN NEW.kind IN ('mail_send', 'reminder')
  AND (json_extract(NEW.payload_json, '$.recipientRole') = 'operator' OR
    (json_extract(NEW.payload_json, '$.recipientRole') IS NULL AND
      ((substr(COALESCE(json_extract(NEW.payload_json, '$.providerIdempotencyKey'), NEW.idempotency_key), 1, 11) = 'connection:'
          AND instr(COALESCE(json_extract(NEW.payload_json, '$.providerIdempotencyKey'), NEW.idempotency_key), ':operator:') > 11)
        OR (substr(COALESCE(json_extract(NEW.payload_json, '$.providerIdempotencyKey'), NEW.idempotency_key), 1, length('request:' || NEW.request_id || ':operator:')) = 'request:' || NEW.request_id || ':operator:'
          AND substr(COALESCE(json_extract(NEW.payload_json, '$.providerIdempotencyKey'), NEW.idempotency_key), -10) = ':submitted'))))
  AND CASE WHEN json_type(NEW.payload_json, '$.personAccess') IS NOT NULL
    THEN NOT EXISTS (SELECT 1 FROM api_hosts person WHERE person.id = json_extract(NEW.payload_json, '$.personAccess.id')
      AND lower(trim(person.notice_email)) = lower(trim(COALESCE(json_extract(NEW.payload_json, '$.wireMail.to'), json_extract(NEW.payload_json, '$.to')))))
    ELSE NOT EXISTS (SELECT 1 FROM operators o WHERE o.removed_at IS NULL
      AND o.normalized_email = lower(trim(COALESCE(json_extract(NEW.payload_json, '$.wireMail.to'), json_extract(NEW.payload_json, '$.to'))))
      AND ((json_type(NEW.payload_json, '$.operatorAccess') IS NULL AND o.access_generation = 0)
        OR (o.id = json_extract(NEW.payload_json, '$.operatorAccess.id')
          AND o.access_generation = json_extract(NEW.payload_json, '$.operatorAccess.generation')))) END
BEGIN
  UPDATE delivery_outbox
    SET payload_json = json_set(payload_json, '$.operatorAccessRevoked', json('true')),
      state = CASE WHEN state IN ('pending', 'processing') THEN 'failed' ELSE state END,
      last_error_code = CASE WHEN state IN ('pending', 'processing') THEN 'operator_removed' ELSE last_error_code END
    WHERE id = NEW.id;
END;
