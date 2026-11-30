-- Exam results now publish for every class of the examination in one action.
-- Per-class exam publications are consolidated into a single publication per
-- exam; class identity is carried by snapshot rows and class summaries.
-- Existing exam snapshots are discarded and will be rebuilt on the next publish.

-- Clear the publication back-reference first so snapshot rows can be removed.
UPDATE result_publications
SET current_snapshot_version_id = NULL
WHERE publication_type = 'EXAM_CLASS';

DELETE FROM result_download_tokens
WHERE publication_id IN (
  SELECT id FROM result_publications WHERE publication_type = 'EXAM_CLASS'
);

DELETE FROM published_result_snapshots
WHERE publication_id IN (
  SELECT id FROM result_publications WHERE publication_type = 'EXAM_CLASS'
);

DELETE FROM result_snapshot_subject_statistics
WHERE snapshot_version_id IN (
  SELECT id FROM result_snapshot_versions
  WHERE publication_id IN (SELECT id FROM result_publications WHERE publication_type = 'EXAM_CLASS')
);

DELETE FROM result_snapshot_class_summaries
WHERE snapshot_version_id IN (
  SELECT id FROM result_snapshot_versions
  WHERE publication_id IN (SELECT id FROM result_publications WHERE publication_type = 'EXAM_CLASS')
);

DELETE FROM result_snapshot_versions
WHERE publication_id IN (
  SELECT id FROM result_publications WHERE publication_type = 'EXAM_CLASS'
);

DELETE FROM result_publications a
USING result_publications b
WHERE a.publication_type = 'EXAM_CLASS'
  AND b.publication_type = 'EXAM_CLASS'
  AND a.school_id = b.school_id
  AND a.academic_year_id = b.academic_year_id
  AND a.examination_id = b.examination_id
  AND a.id > b.id;

ALTER TABLE result_publications ALTER COLUMN class_id DROP NOT NULL;

UPDATE result_publications
SET class_id = NULL,
    status = 'UNPUBLISHED',
    current_version = 0,
    current_snapshot_version_id = NULL,
    access_pin_hash = NULL,
    stale_source = false,
    stale_detected_at = NULL,
    stale_reason = NULL,
    last_unpublished_at = now(),
    last_unpublish_reason = 'Result publication now covers all classes of the examination.'
WHERE publication_type = 'EXAM_CLASS'
  AND EXISTS (SELECT 1 FROM schools s WHERE s.id = result_publications.school_id);

DROP INDEX IF EXISTS uq_publication_exam_class;
CREATE UNIQUE INDEX uq_publication_exam_class
  ON result_publications (school_id, academic_year_id, examination_id)
  WHERE publication_type = 'EXAM_CLASS';

-- A snapshot version can now contain the same subject for several classes.
DROP INDEX IF EXISTS result_snapshot_subject_statistics_version_subject_uq;
CREATE UNIQUE INDEX result_snapshot_subject_statistics_version_subject_uq
  ON result_snapshot_subject_statistics (school_id, snapshot_version_id, class_id, subject_id);

-- Exam status is now two-state: publishing locks, unpublishing unlocks.
ALTER TABLE examinations ALTER COLUMN status DROP DEFAULT;
ALTER TYPE examination_status RENAME TO examination_status_old;
CREATE TYPE examination_status AS ENUM ('UNLOCKED', 'LOCKED');
ALTER TABLE examinations
  ALTER COLUMN status TYPE examination_status
  USING (CASE WHEN status = 'LOCKED' THEN 'LOCKED' ELSE 'UNLOCKED' END)::examination_status;
ALTER TABLE examinations ALTER COLUMN status SET DEFAULT 'UNLOCKED';
DROP TYPE examination_status_old;
