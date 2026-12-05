-- Delete the old "Jacob" test account (2026-12-05).
-- Run step 1 alone first. Only run step 2 if step 1 shows exactly ONE row
-- and it's the old test account (not "freak man").

-- STEP 1: preview
SELECT m.id, m.name, m.slug, m.email, m.is_curator, m.is_admin, m.created_at,
  (SELECT count(*) FROM songs s WHERE s.curator_id = m.id)                   AS songs_curated,
  (SELECT count(*) FROM songs s WHERE s.submitted_by_member_id = m.id)       AS songs_submitted
FROM members m
WHERE lower(m.name) = 'jacob' OR m.slug = 'jacob';

-- STEP 2: delete (replace 123 with the id from step 1)
-- Likes, ratings, comments, saves, notes, login codes etc. delete with it
-- (cascade). Songs it added stay, with the curator/submitter left blank.
BEGIN;
DELETE FROM members WHERE id = 123 AND lower(name) = 'jacob';
-- Should say DELETE 1. If not, run ROLLBACK; instead of COMMIT;
COMMIT;
