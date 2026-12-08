-- Completing now needs a screenshot. What each one shows, as {task id: value}.
ALTER TABLE proofs ADD COLUMN proven TEXT;

-- A clean start, chosen by the owner: everything so far was test data. Players
-- are kept. Screenshots are hidden, not deleted.
DELETE FROM progress;
DELETE FROM events;
UPDATE proofs SET removed_at = unixepoch() * 1000 WHERE removed_at IS NULL;
