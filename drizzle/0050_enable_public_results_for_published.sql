-- Publishing a result is an explicit decision to release it. The public
-- directory, options and lookup queries require school_settings.public_results_enabled,
-- which defaults to false, so a school could publish successfully and still see
-- nothing on the public portal. Publishing now opens the gate atomically.
--
-- Backfill schools that already have an active publication but were published
-- while the portal flag was still disabled, so their results become visible.

UPDATE school_settings
SET public_results_enabled = true
WHERE public_results_enabled = false
  AND EXISTS (
    SELECT 1
    FROM result_publications rp
    WHERE rp.school_id = school_settings.school_id
      AND rp.status = 'PUBLISHED'
  );
