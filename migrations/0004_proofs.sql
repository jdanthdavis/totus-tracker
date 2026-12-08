-- Screenshots uploaded as proof. The image itself is in R2 under object_key.
CREATE TABLE proofs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  group_id TEXT NOT NULL,
  task_ids TEXT NOT NULL,         -- JSON array of the tasks the image shows
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER              -- hidden, but the image is kept
);
CREATE INDEX proofs_owner ON proofs (profile_id);
