-- Players pick their name; there are no tokens.
DROP INDEX profiles_token;
ALTER TABLE profiles DROP COLUMN token_hash;
-- Removed players keep their row so the id is never handed to someone else,
-- whose list a browser still holding the old id could then write to.
ALTER TABLE profiles ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX profiles_name ON profiles (lower(name)) WHERE removed = 0;
