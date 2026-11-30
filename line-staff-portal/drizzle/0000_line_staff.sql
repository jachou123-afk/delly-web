CREATE TABLE IF NOT EXISTS line_staff_accounts (
  account_key TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'revoked')),
  requested_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  access_version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS line_staff_accounts_channel_requested
  ON line_staff_accounts (channel_id, requested_at DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS line_staff_login_flows (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS line_staff_login_flows_expiration
  ON line_staff_login_flows (expires_at);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS line_staff_sessions (
  token_hash TEXT PRIMARY KEY,
  account_key TEXT NOT NULL REFERENCES line_staff_accounts (account_key) ON DELETE CASCADE,
  access_version INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS line_staff_sessions_expiration
  ON line_staff_sessions (expires_at);
