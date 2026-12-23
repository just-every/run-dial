-- Money a client paid at the desk for one visit, as somebody wrote it down. Dial moved none of it: this is a note beside
-- the visit, apart from booking_payments, which only a payment provider's own event may fill. Amounts are hundredths of
-- the currency. A row changes once, when it is taken back, and stays readable. Only adds: one table, two indexes, one trigger.
CREATE TABLE booking_desk_money (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  paid_on TEXT NOT NULL CHECK (date(paid_on) IS paid_on),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card_reader', 'bank_transfer', 'other')),
  operator_id TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  taken_back_at TEXT,
  taken_back_by TEXT,
  CHECK ((taken_back_at IS NULL) = (taken_back_by IS NULL))
);
CREATE INDEX booking_desk_money_booking_idx ON booking_desk_money(booking_id);
CREATE INDEX booking_desk_money_day_idx ON booking_desk_money(paid_on);
CREATE TRIGGER booking_desk_money_take_back_only
  BEFORE UPDATE ON booking_desk_money
  WHEN OLD.taken_back_at IS NOT NULL OR NEW.taken_back_at IS NULL
    OR NEW.id IS NOT OLD.id OR NEW.booking_id IS NOT OLD.booking_id OR NEW.amount_cents IS NOT OLD.amount_cents
    OR NEW.currency IS NOT OLD.currency OR NEW.paid_on IS NOT OLD.paid_on OR NEW.method IS NOT OLD.method
    OR NEW.operator_id IS NOT OLD.operator_id OR NEW.recorded_by IS NOT OLD.recorded_by OR NEW.recorded_at IS NOT OLD.recorded_at
  BEGIN SELECT RAISE(ABORT, 'desk_money_immutable'); END;
