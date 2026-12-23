-- INTEG-004: one connection to the tool that keeps the company's deals. Dial tells it what happens to
-- calls. The position says what was told already; no event, name or address is kept here. The key is
-- sealed and never leaves in a backup.
CREATE TABLE sales_connections (
 id TEXT PRIMARY KEY NOT NULL CHECK (id = 'default'),
 generation TEXT NOT NULL,
 endpoint TEXT NOT NULL,
 secret_ciphertext TEXT NOT NULL,
 told_after TEXT NOT NULL,
 connected_at TEXT NOT NULL,
 last_told_at TEXT,
 problem TEXT CHECK (problem IN ('unreachable', 'refused')),
 problem_since TEXT,
 refused_events INTEGER NOT NULL DEFAULT 0,
 lease_until TEXT,
 CHECK ((problem IS NULL) = (problem_since IS NULL))
) STRICT;
