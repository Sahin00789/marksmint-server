-- Admission numbers are no longer part of student identity. Roll number
-- (unique per class and year) plus student name identify rows in imports.

DROP INDEX IF EXISTS "public"."students_school_admission_uq";
--> statement-breakpoint

ALTER TABLE "public"."students"
  DROP CONSTRAINT IF EXISTS "students_admission_len",
  DROP COLUMN IF EXISTS "admission_number";
