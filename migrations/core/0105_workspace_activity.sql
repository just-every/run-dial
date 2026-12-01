CREATE TABLE workspace_activity (
 id TEXT PRIMARY KEY NOT NULL,
 actor_type TEXT NOT NULL CHECK (actor_type IN ('operator', 'api_credential', 'agent')),
 actor_id TEXT,
 happened_at TEXT NOT NULL,
 action TEXT NOT NULL CHECK (action IN ('signed_in', 'event_published', 'requests_opened',
   'workflow_created', 'workflow_updated', 'workflow_removed')),
 subject_kind TEXT NOT NULL CHECK (subject_kind IN ('workspace', 'event_type', 'workflow')),
 subject_id TEXT
);
CREATE INDEX workspace_activity_time ON workspace_activity(happened_at DESC, id DESC);
CREATE INDEX workspace_activity_actor ON workspace_activity(actor_type, actor_id);
CREATE INDEX anonymized_audit_workspace_time ON anonymized_audit(happened_at DESC, id DESC)
 WHERE action = 'erased' AND entity_kind IN ('booking', 'availability_request');

-- Session creation is shared by native links, first-owner claims, and dev sign-in.
-- Keep no session identifiers, token material, or submitted identity data.
CREATE TRIGGER workspace_activity_sign_in AFTER INSERT ON oa_sessions
WHEN new.kind IN ('native', 'oidc', 'password', 'dev') AND new.revoked_at IS NULL
BEGIN
 INSERT INTO workspace_activity(id, actor_type, actor_id, happened_at, action, subject_kind)
 VALUES (lower(hex(randomblob(16))), 'operator', new.operator_id,
   strftime('%Y-%m-%dT%H:%M:%fZ', new.created_at / 1000.0, 'unixepoch'), 'signed_in', 'workspace');
END;
