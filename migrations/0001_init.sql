CREATE TABLE profiles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE progress (
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  task_id TEXT NOT NULL,
  value TEXT NOT NULL,           -- JSON: true, 1717 or "200M"
  updated_at INTEGER NOT NULL,   -- milliseconds since epoch
  PRIMARY KEY (profile_id, task_id)
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  kind TEXT NOT NULL CHECK (kind IN ('group_finished', 'category_complete')),
  ref_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One row per transition ever, which is what stops repeat Discord posts.
CREATE UNIQUE INDEX events_once ON events (profile_id, kind, ref_id);

INSERT INTO profiles (id, name, created_at) VALUES (1, 'default', unixepoch() * 1000);
