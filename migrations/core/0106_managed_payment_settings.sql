-- Keep local prices and payment terms valid when a shared setting changes.
CREATE VIEW managed_event_payment_conflicts AS
 SELECT e.id
 FROM event_types e
 LEFT JOIN event_type_payment_terms t ON t.event_type_id=e.id
 LEFT JOIN event_type_prices base ON base.event_type_id=e.id AND base.duration_minutes=0
 LEFT JOIN event_booking_policies policy ON policy.event_type_id=e.id
 WHERE (
   EXISTS (SELECT 1 FROM managed_event_templates m WHERE m.source_event_type_id=e.id)
   OR EXISTS (SELECT 1 FROM managed_event_copies c WHERE c.id=e.id)
 ) AND (
   EXISTS (SELECT 1 FROM event_type_prices p WHERE p.event_type_id=e.id AND p.duration_minutes<>0
     AND p.duration_minutes NOT IN (SELECT value FROM json_each(e.duration_options_json)))
   OR EXISTS (
     SELECT 1 FROM json_each(e.duration_options_json) d
     LEFT JOIN event_type_prices p ON p.event_type_id=e.id AND p.duration_minutes=d.value
     WHERE (p.amount_cents IS NULL AND base.amount_cents IS NULL
       AND (t.deposit_kind<>'none' OR EXISTS (SELECT 1 FROM event_type_prices priced WHERE priced.event_type_id=e.id)))
       OR (t.deposit_kind='fixed' AND (COALESCE(p.amount_cents,base.amount_cents)-t.deposit_value)<50)
       OR (t.deposit_kind='percent' AND (
         round(COALESCE(p.amount_cents,base.amount_cents)*t.deposit_value/100.0)<50
         OR COALESCE(p.amount_cents,base.amount_cents)-round(COALESCE(p.amount_cents,base.amount_cents)*t.deposit_value/100.0)<50
       ))
   )
   OR COALESCE(policy.cancellation_cutoff_minutes,0)>t.free_window_hours*60
 );

CREATE TABLE managed_payment_assertions (
 value INTEGER NOT NULL CONSTRAINT managed_template_payment_conflict CHECK (value=1)
);

CREATE TRIGGER managed_event_payment_duration AFTER UPDATE OF duration_minutes,duration_options_json ON event_types
WHEN (NEW.duration_minutes,NEW.duration_options_json) IS NOT (OLD.duration_minutes,OLD.duration_options_json)
 AND EXISTS (SELECT 1 FROM managed_event_payment_conflicts WHERE id=NEW.id)
BEGIN
 SELECT RAISE(ABORT,'managed_template_payment_conflict');
END;

CREATE TRIGGER managed_event_payment_distribution AFTER INSERT ON managed_event_copies
WHEN EXISTS (SELECT 1 FROM managed_event_payment_conflicts WHERE id=NEW.id)
BEGIN
 SELECT RAISE(ABORT,'managed_template_payment_conflict');
END;

CREATE TRIGGER managed_event_payment_cutoff_insert AFTER INSERT ON event_booking_policies
WHEN EXISTS (SELECT 1 FROM managed_event_payment_conflicts WHERE id=NEW.event_type_id)
BEGIN
 SELECT RAISE(ABORT,'managed_template_payment_conflict');
END;

CREATE TRIGGER managed_event_payment_cutoff_update AFTER UPDATE OF cancellation_cutoff_minutes ON event_booking_policies
WHEN NEW.cancellation_cutoff_minutes IS NOT OLD.cancellation_cutoff_minutes
 AND EXISTS (SELECT 1 FROM managed_event_payment_conflicts WHERE id=NEW.event_type_id)
BEGIN
 SELECT RAISE(ABORT,'managed_template_payment_conflict');
END;
