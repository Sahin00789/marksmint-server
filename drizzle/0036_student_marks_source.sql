DO $$
BEGIN
  CREATE TYPE marks_entry_source AS ENUM ('RAPID', 'EXCEL', 'GRID');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE student_marks ADD COLUMN IF NOT EXISTS last_updated_source marks_entry_source;
