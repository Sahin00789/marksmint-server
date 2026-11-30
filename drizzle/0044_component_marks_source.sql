ALTER TABLE student_mark_components ADD COLUMN IF NOT EXISTS last_updated_source marks_entry_source;
ALTER TABLE student_mark_component_drafts ADD COLUMN IF NOT EXISTS last_updated_source marks_entry_source;
