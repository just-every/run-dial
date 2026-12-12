CREATE TABLE IF NOT EXISTS agent_door_access_revocations (
  issuer TEXT NOT NULL,
  origin TEXT NOT NULL,
  business TEXT NOT NULL,
  installation_id TEXT NOT NULL,
  token_id TEXT NOT NULL,
  token_exp INTEGER NOT NULL,
  PRIMARY KEY (issuer, origin, business, installation_id, token_id)
);
CREATE INDEX IF NOT EXISTS agent_door_access_revocations_expiry ON agent_door_access_revocations(token_exp);
