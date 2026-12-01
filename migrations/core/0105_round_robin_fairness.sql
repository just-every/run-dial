CREATE TABLE round_robin_pools (
  id TEXT PRIMARY KEY NOT NULL,
  event_type_id TEXT NOT NULL UNIQUE REFERENCES event_types(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE round_robin_pool_hosts (
  id TEXT PRIMARY KEY NOT NULL,
  pool_id TEXT NOT NULL REFERENCES round_robin_pools(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL,
  weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 100),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (pool_id, host_id)
);

CREATE TABLE round_robin_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  pool_host_id TEXT NOT NULL REFERENCES round_robin_pool_hosts(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX round_robin_assignments_window ON round_robin_assignments(pool_host_id, assigned_at DESC, booking_id DESC);

-- The audit event is also the reset marker. Both facts are committed by one insert.
-- Operator erasure clears the actor attribution explicitly and preserves the reset.
CREATE TABLE workspace_audit (
  id TEXT PRIMARY KEY NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('round_robin_window_reset')),
  subject_id TEXT NOT NULL,
  actor_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX workspace_audit_subject ON workspace_audit(action, subject_id, created_at DESC, id DESC);
