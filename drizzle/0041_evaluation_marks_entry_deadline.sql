-- Per-evaluation marks entry deadline, independent of the scheduled exam end time.
alter table assessment_components
  add column if not exists marks_entry_deadline timestamptz;
