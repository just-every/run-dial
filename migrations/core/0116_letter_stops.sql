-- Who said "do not write to me", to Dial or elsewhere. It holds back letters only: a blocked address keeps its stricter
-- meaning in blocked_address_rules. The position is the order in which Dial learned of a stop and is never used twice.
-- Erasure replaces the address with a one-way mark. lifted_at is when an owner or admin lifted the stop: a yes to mail,
-- which an older stop does not undo. told_at is when the company's mail relay knew of it.
-- Only adds one table and depends on no other, so it can be renumbered.
CREATE TABLE letter_stops (
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL UNIQUE,
  erased INTEGER NOT NULL DEFAULT 0 CHECK (erased IN (0, 1)),
  stopped_at TEXT NOT NULL,
  said_to TEXT NOT NULL,
  lifted_at TEXT,
  told_at TEXT,
  CHECK (erased = 0 OR said_to = '')
);
