-- Locking an exam replaces its older result snapshots with a freshly generated
-- version. Snapshot rows stay immutable to updates, but controlled deletion is
-- required so the old version can be removed atomically before the new one is
-- generated (see generateExamResultSnapshotsOnLock).
DROP TRIGGER IF EXISTS published_result_snapshots_immutable ON published_result_snapshots;
DROP TRIGGER IF EXISTS result_snapshot_class_summaries_immutable ON result_snapshot_class_summaries;
DROP TRIGGER IF EXISTS result_snapshot_subject_statistics_immutable ON result_snapshot_subject_statistics;

CREATE TRIGGER published_result_snapshots_immutable
  BEFORE UPDATE ON published_result_snapshots
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
CREATE TRIGGER result_snapshot_class_summaries_immutable
  BEFORE UPDATE ON result_snapshot_class_summaries
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
CREATE TRIGGER result_snapshot_subject_statistics_immutable
  BEFORE UPDATE ON result_snapshot_subject_statistics
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
