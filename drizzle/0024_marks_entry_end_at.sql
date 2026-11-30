ALTER TABLE exam_subject_configurations
  ADD COLUMN IF NOT EXISTS marks_entry_end_at timestamptz;
