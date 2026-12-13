CREATE TABLE ops_snapshots (
  node_id TEXT NOT NULL,
  section TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  collected_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (node_id, section)
);

CREATE TABLE log_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  unit TEXT NOT NULL,
  level TEXT NOT NULL,
  ts INTEGER NOT NULL,
  msg TEXT NOT NULL
);

CREATE INDEX idx_log_lines_ts ON log_lines (ts DESC);
CREATE INDEX idx_log_lines_scope_id ON log_lines (scope, id);

CREATE TABLE ops_commands (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  intent_expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  claimed_at INTEGER,
  finished_at INTEGER,
  exit_code INTEGER,
  output TEXT
);

CREATE INDEX idx_ops_commands_status ON ops_commands (status, created_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_audit_log_time ON audit_log (created_at DESC);
