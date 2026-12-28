CREATE TABLE instagram_posts (
  id TEXT PRIMARY KEY,
  published_at TEXT NOT NULL,
  post TEXT NOT NULL CHECK (json_valid(post)),
  editorial_title TEXT,
  editorial_category TEXT,
  last_seen_run TEXT,
  missing_scans INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX instagram_posts_feed ON instagram_posts (published_at DESC, id DESC)
  WHERE missing_scans < 2;

CREATE TABLE instagram_sync (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  run_id TEXT,
  started_at INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT
);

INSERT INTO instagram_sync (singleton) VALUES (1);

CREATE TABLE instagram_credentials (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  bootstrap_fingerprint TEXT NOT NULL,
  sealed_token TEXT,
  expires_at INTEGER NOT NULL DEFAULT 0,
  refresh_attempt_at INTEGER NOT NULL DEFAULT 0
);
