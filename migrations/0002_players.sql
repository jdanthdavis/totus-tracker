-- One personal access token per player; only its SHA-256 hash is stored.
ALTER TABLE profiles ADD COLUMN token_hash TEXT;
-- Off until the player has entered their existing progress.
ALTER TABLE profiles ADD COLUMN announce INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX profiles_token ON profiles (token_hash);
