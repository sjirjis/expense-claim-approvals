CREATE TABLE IF NOT EXISTS sandboxes (
  id TEXT PRIMARY KEY,
  last_seen INTEGER NOT NULL,
  fail_email INTEGER NOT NULL DEFAULT 0,
  offset_ms INTEGER NOT NULL DEFAULT 0,
  next_no INTEGER NOT NULL DEFAULT 1005
);
CREATE TABLE IF NOT EXISTS claims (
  sandbox_id TEXT NOT NULL,
  no INTEGER NOT NULL,
  who TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  spent_on TEXT NOT NULL,
  cents INTEGER NOT NULL,
  receipt TEXT NOT NULL,
  status TEXT NOT NULL,
  owner TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  reached_finance INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER NOT NULL,
  waiting_since INTEGER NOT NULL,
  decided_at INTEGER,
  reminded_at INTEGER,
  last_op TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (sandbox_id, no)
);
-- History is append-only: no code edits it, and the database refuses edits.
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sandbox_id TEXT NOT NULL,
  no INTEGER NOT NULL,
  at INTEGER NOT NULL,
  who TEXT NOT NULL,
  what TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS history_sb ON history (sandbox_id, no, id);
CREATE TRIGGER IF NOT EXISTS history_no_edit BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT, 'history cannot be edited'); END;
CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sandbox_id TEXT NOT NULL,
  no INTEGER NOT NULL,
  at INTEGER NOT NULL,
  to_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting',
  sent_at INTEGER,
  op TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS emails_sb ON emails (sandbox_id, id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sandbox_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  level TEXT NOT NULL,
  msg TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_sb ON events (sandbox_id, id);
