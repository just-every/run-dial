-- One currency for the installation, chosen by its owner. Everything here before stays in US dollars: every default is
-- 'usd', and the four payment tables are built again only because SQLite cannot change their CHECK (currency = 'usd') in
-- place. Each rebuild copies the rows with their rowids, writes them back, and only then creates the table's indexes and
-- triggers, so no copied row announces a payment again. Nothing refers to this file by number.
ALTER TABLE payment_settings ADD COLUMN currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]');
ALTER TABLE booking_payment_terms ADD COLUMN currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]');
ALTER TABLE payment_products ADD COLUMN currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]');
ALTER TABLE payment_entitlements ADD COLUMN currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]');
-- NULL is an amount kept before currencies: US dollars.
ALTER TABLE anonymized_audit ADD COLUMN currency TEXT;

CREATE TABLE event_type_prices_kept AS SELECT rowid AS kept_rowid, event_type_id, duration_minutes, amount_cents, currency, created_at, updated_at FROM event_type_prices;
DROP TABLE event_type_prices;
CREATE TABLE event_type_prices (
  event_type_id TEXT NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0 AND duration_minutes <= 480),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 50 AND amount_cents <= 99999999),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_type_id, duration_minutes)
);
INSERT INTO event_type_prices (rowid, event_type_id, duration_minutes, amount_cents, currency, created_at, updated_at) SELECT kept_rowid, event_type_id, duration_minutes, amount_cents, currency, created_at, updated_at FROM event_type_prices_kept;
DROP TABLE event_type_prices_kept;
CREATE TRIGGER group_price_insert BEFORE INSERT ON event_type_prices
WHEN EXISTS (SELECT 1 FROM event_types WHERE id=NEW.event_type_id AND group_capacity IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'group_payment_unsupported'); END;
CREATE TRIGGER group_price_update BEFORE UPDATE ON event_type_prices
WHEN EXISTS (SELECT 1 FROM event_types WHERE id=NEW.event_type_id AND group_capacity IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'group_payment_unsupported'); END;

CREATE TABLE payment_holds_kept AS SELECT rowid AS kept_rowid, id, nonce_id, event_type_id, link_id, account_id, state, start_at, end_at, occupied_start_at, occupied_end_at, host_date, amount_cents, currency, checkout_session_id, checkout_url, return_token_hash, return_expires_at, claim_json, invitee_email_folded, booking_id, ended_reason, expires_at, created_at, updated_at, kind FROM payment_holds;
DROP TABLE payment_holds;
CREATE TABLE payment_holds (
  id TEXT PRIMARY KEY NOT NULL,
  nonce_id TEXT NOT NULL UNIQUE,
  event_type_id TEXT NOT NULL,
  link_id TEXT,
  account_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('held', 'processing', 'confirmed', 'released', 'unbookable')),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  occupied_start_at TEXT NOT NULL,
  occupied_end_at TEXT NOT NULL,
  host_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]'),
  checkout_session_id TEXT UNIQUE,
  checkout_url TEXT,
  return_token_hash TEXT NOT NULL UNIQUE,
  return_expires_at TEXT NOT NULL,
  claim_json TEXT,
  invitee_email_folded TEXT,
  booking_id TEXT,
  ended_reason TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'setup')),
  CHECK ((kind = 'payment' AND amount_cents > 0) OR (kind = 'setup' AND amount_cents = 0))
);
INSERT INTO payment_holds (rowid, id, nonce_id, event_type_id, link_id, account_id, state, start_at, end_at, occupied_start_at, occupied_end_at, host_date, amount_cents, currency, checkout_session_id, checkout_url, return_token_hash, return_expires_at, claim_json, invitee_email_folded, booking_id, ended_reason, expires_at, created_at, updated_at, kind) SELECT kept_rowid, id, nonce_id, event_type_id, link_id, account_id, state, start_at, end_at, occupied_start_at, occupied_end_at, host_date, amount_cents, currency, checkout_session_id, checkout_url, return_token_hash, return_expires_at, claim_json, invitee_email_folded, booking_id, ended_reason, expires_at, created_at, updated_at, kind FROM payment_holds_kept;
DROP TABLE payment_holds_kept;
CREATE INDEX payment_holds_active_idx ON payment_holds(state, occupied_start_at, occupied_end_at);
CREATE INDEX payment_holds_due_idx ON payment_holds(state, expires_at);
CREATE INDEX payment_holds_email_idx ON payment_holds(invitee_email_folded);
CREATE TRIGGER erasure_payment_hold_admission BEFORE INSERT ON payment_holds
WHEN EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=NEW.invitee_email_folded)
BEGIN SELECT RAISE(ABORT,'person_erasure_in_progress'); END;
CREATE TRIGGER erasure_payment_hold_email_change BEFORE UPDATE OF invitee_email_folded ON payment_holds
WHEN NEW.invitee_email_folded IS NOT OLD.invitee_email_folded AND
 EXISTS(SELECT 1 FROM person_erasure_locks WHERE email IN (OLD.invitee_email_folded,NEW.invitee_email_folded))
BEGIN SELECT RAISE(ABORT,'person_erasure_in_progress'); END;

CREATE TABLE booking_payments_kept AS SELECT rowid AS kept_rowid, id, booking_id, provider, account_id, amount_cents, currency, checkout_session_id, payment_intent_id, status, paid_at, created_at, updated_at, kind, tax_cents, tax_summary FROM booking_payments;
DROP TABLE booking_payments;
CREATE TABLE booking_payments (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'stripe' CHECK (provider = 'stripe'),
  account_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]'),
  checkout_session_id TEXT NOT NULL UNIQUE,
  payment_intent_id TEXT,
  status TEXT NOT NULL DEFAULT 'paid' CHECK (status = 'paid'),
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'deposit')),
  tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  tax_summary TEXT
);
INSERT INTO booking_payments (rowid, id, booking_id, provider, account_id, amount_cents, currency, checkout_session_id, payment_intent_id, status, paid_at, created_at, updated_at, kind, tax_cents, tax_summary) SELECT kept_rowid, id, booking_id, provider, account_id, amount_cents, currency, checkout_session_id, payment_intent_id, status, paid_at, created_at, updated_at, kind, tax_cents, tax_summary FROM booking_payments_kept;
DROP TABLE booking_payments_kept;
CREATE TRIGGER webhook_initial_payment AFTER INSERT ON booking_payments WHEN 1 BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,'payment:' || NEW.booking_id,'booking.payment.v1',b.id,
 json_object('id','payment:' || NEW.booking_id,'type','booking.payment.v1','occurredAt',NEW.paid_at,'data',json(json_set(json_object('bookingId',b.id,'eventTypeId',b.event_type_id,'state',b.state,'sequence',o.sequence,'startAt',o.start_at,'endAt',o.end_at,'durationMinutes',b.duration_minutes,'attribution',json(b.attribution_json)),'$.payment',json_object('kind',NEW.kind,'amountCents',NEW.amount_cents,'currency',NEW.currency)))),
 NEW.paid_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.paid_at,'+24 hours'),NEW.paid_at,NEW.paid_at
 FROM webhook_subscriptions s JOIN bookings b ON b.id=NEW.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='booking.payment.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=COALESCE((SELECT host_id FROM api_event_hosts WHERE event_type_id=b.event_type_id),(SELECT id FROM host_profiles WHERE singleton_key='default'))) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=b.event_type_id))))
 AND (NOT EXISTS(SELECT 1 FROM person_erasure_locks l WHERE l.email=b.invitee_email_folded));
END;

CREATE TABLE payment_movements_kept AS SELECT rowid AS kept_rowid, id, booking_id, kind, amount_cents, currency, status, actor_type, actor_id, reason, account_id, source_ref, processor_ref, checkout_session_id, checkout_url, checkout_attempt, failure_code, idempotency_key, created_at, updated_at, tax_cents, tax_summary, invoice_id, invoice_number, invoice_url, stripe_customer_id, stripe_customer_observed FROM payment_movements;
DROP TABLE payment_movements;
CREATE TABLE payment_movements (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('balance', 'invoice', 'refund', 'late_cancel_fee', 'no_show_fee')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency GLOB '[a-z][a-z][a-z]'),
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('invitee', 'operator', 'policy')),
  actor_id TEXT,
  reason TEXT NOT NULL,
  account_id TEXT NOT NULL,
  source_ref TEXT,
  processor_ref TEXT,
  checkout_session_id TEXT UNIQUE,
  checkout_url TEXT,
  checkout_attempt INTEGER NOT NULL DEFAULT 0,
  failure_code TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  tax_summary TEXT,
  invoice_id TEXT UNIQUE,
  invoice_number TEXT,
  invoice_url TEXT,
  stripe_customer_id TEXT,
  stripe_customer_observed INTEGER NOT NULL DEFAULT 0 CHECK(stripe_customer_observed IN (0,1))
);
INSERT INTO payment_movements (rowid, id, booking_id, kind, amount_cents, currency, status, actor_type, actor_id, reason, account_id, source_ref, processor_ref, checkout_session_id, checkout_url, checkout_attempt, failure_code, idempotency_key, created_at, updated_at, tax_cents, tax_summary, invoice_id, invoice_number, invoice_url, stripe_customer_id, stripe_customer_observed) SELECT kept_rowid, id, booking_id, kind, amount_cents, currency, status, actor_type, actor_id, reason, account_id, source_ref, processor_ref, checkout_session_id, checkout_url, checkout_attempt, failure_code, idempotency_key, created_at, updated_at, tax_cents, tax_summary, invoice_id, invoice_number, invoice_url, stripe_customer_id, stripe_customer_observed FROM payment_movements_kept;
DROP TABLE payment_movements_kept;
CREATE INDEX payment_movements_booking_idx ON payment_movements(booking_id, created_at);
CREATE INDEX payment_movements_pending_idx ON payment_movements(status, updated_at) WHERE status = 'pending';
CREATE UNIQUE INDEX payment_movements_fee_once_idx ON payment_movements(booking_id, kind) WHERE kind IN ('late_cancel_fee', 'no_show_fee');
CREATE UNIQUE INDEX payment_movements_balance_once_idx ON payment_movements(booking_id) WHERE kind = 'balance';
CREATE UNIQUE INDEX payment_movements_invoice_once_idx ON payment_movements(booking_id) WHERE kind = 'invoice';
CREATE TRIGGER webhook_payment_movement AFTER UPDATE OF status ON payment_movements WHEN NEW.status='succeeded' AND OLD.status<>'succeeded' BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,'movement:' || NEW.id,'booking.payment.v1',b.id,
 json_object('id','movement:' || NEW.id,'type','booking.payment.v1','occurredAt',NEW.updated_at,'data',json(json_set(json_object('bookingId',b.id,'eventTypeId',b.event_type_id,'state',b.state,'sequence',o.sequence,'startAt',o.start_at,'endAt',o.end_at,'durationMinutes',b.duration_minutes,'attribution',json(b.attribution_json)),'$.payment',json_object('kind',NEW.kind,'amountCents',NEW.amount_cents,'currency',NEW.currency)))),
 NEW.updated_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at,'+24 hours'),NEW.updated_at,NEW.updated_at
 FROM webhook_subscriptions s JOIN bookings b ON b.id=NEW.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='booking.payment.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=COALESCE((SELECT host_id FROM api_event_hosts WHERE event_type_id=b.event_type_id),(SELECT id FROM host_profiles WHERE singleton_key='default'))) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=b.event_type_id))))
 AND (NOT EXISTS(SELECT 1 FROM person_erasure_locks l WHERE l.email=b.invitee_email_folded));
END;

-- A price, a held payment and a purchased credit are in the installation's currency at the moment they are written, and
-- later money on a booking is in the booking's own, or in the installation's when none was agreed yet. A change of
-- currency that lands between reading and writing is refused here, and so is an older Dial that would write 'usd' into
-- an installation that is paid in something else.
CREATE TRIGGER payment_currency_price BEFORE INSERT ON event_type_prices
WHEN NEW.currency <> COALESCE((SELECT currency FROM payment_settings WHERE singleton_key='default'),'usd')
BEGIN SELECT RAISE(ABORT,'payment_currency_changed'); END;
CREATE TRIGGER payment_currency_hold BEFORE INSERT ON payment_holds
WHEN NEW.currency <> COALESCE((SELECT currency FROM payment_settings WHERE singleton_key='default'),'usd')
BEGIN SELECT RAISE(ABORT,'payment_currency_changed'); END;
CREATE TRIGGER payment_currency_product BEFORE INSERT ON payment_products
WHEN NEW.currency <> COALESCE((SELECT currency FROM payment_settings WHERE singleton_key='default'),'usd')
BEGIN SELECT RAISE(ABORT,'payment_currency_changed'); END;
CREATE TRIGGER payment_currency_entitlement BEFORE INSERT ON payment_entitlements
WHEN NEW.currency <> COALESCE((SELECT currency FROM payment_settings WHERE singleton_key='default'),'usd')
BEGIN SELECT RAISE(ABORT,'payment_currency_changed'); END;
CREATE TRIGGER payment_currency_movement BEFORE INSERT ON payment_movements
WHEN NEW.currency <> COALESCE((SELECT currency FROM booking_payment_terms WHERE booking_id=NEW.booking_id),(SELECT currency FROM booking_payments WHERE booking_id=NEW.booking_id),(SELECT currency FROM payment_movements WHERE booking_id=NEW.booking_id ORDER BY created_at,id LIMIT 1),(SELECT currency FROM payment_settings WHERE singleton_key='default'),'usd')
BEGIN SELECT RAISE(ABORT,'payment_currency_changed'); END;
