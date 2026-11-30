-- Remove attendance and holiday support. Attendance tables were never created
-- by a committed migration, so they are dropped defensively with IF EXISTS.

DO $$
BEGIN
  IF to_regclass('public.export_jobs') IS NOT NULL THEN
    ALTER TABLE public.export_jobs ALTER COLUMN "type" DROP DEFAULT;
    ALTER TABLE public.export_jobs ALTER COLUMN "type" TYPE text USING "type"::text;
    DELETE FROM public.export_jobs
    WHERE "type" IN ('ATTENDANCE_XLSX', 'ATTENDANCE_REGISTER_PDF', 'ATTENDANCE_SUMMARY_PDF');
  END IF;
END $$;

DROP TYPE IF EXISTS "public"."export_type";
CREATE TYPE "public"."export_type" AS ENUM(
  'STUDENTS_XLSX',
  'CLASS_LIST_XLSX',
  'MARKS_XLSX',
  'RESULT_SNAPSHOTS_XLSX',
  'MARKSHEET_PDF',
  'CLASS_RESULTS_PDF',
  'TABULATION_PDF',
  'MERIT_LIST_PDF',
  'OVERALL_MARKSHEET_PDF',
  'OVERALL_CLASS_RESULTS_PDF',
  'OVERALL_MERIT_LIST_PDF',
  'STUDENT_PROFILE_PDF',
  'EXAM_SUMMARY_PDF'
);

DO $$
BEGIN
  IF to_regclass('public.export_jobs') IS NOT NULL THEN
    ALTER TABLE public.export_jobs
      ALTER COLUMN "type" TYPE "public"."export_type"
      USING "type"::text::"public"."export_type";
  END IF;
END $$;

DROP TABLE IF EXISTS "public"."attendance_records" CASCADE;
DROP TABLE IF EXISTS "public"."attendance_sessions" CASCADE;
DROP TABLE IF EXISTS "public"."class_attendance_assignments" CASCADE;
DROP TABLE IF EXISTS "public"."school_holidays" CASCADE;

DROP TYPE IF EXISTS "public"."attendance_status";
DROP TYPE IF EXISTS "public"."attendance_session_status";
DROP TYPE IF EXISTS "public"."holiday_type";

ALTER TABLE "public"."school_settings"
  DROP CONSTRAINT IF EXISTS "school_settings_weekly_offs_range";
ALTER TABLE "public"."school_settings" DROP COLUMN IF EXISTS "weekly_offs";
ALTER TABLE "public"."school_settings" DROP COLUMN IF EXISTS "attendance_policy";

ALTER TABLE IF EXISTS "public"."import_jobs"
  DROP CONSTRAINT IF EXISTS "import_jobs_context_required";
ALTER TABLE IF EXISTS "public"."import_jobs"
  DROP CONSTRAINT IF EXISTS "import_jobs_attendance_month_first_day";
ALTER TABLE IF EXISTS "public"."import_jobs" DROP COLUMN IF EXISTS "attendance_month";

DO $$
BEGIN
  IF to_regclass('public.import_jobs') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'import_jobs_context_required'
        AND conrelid = to_regclass('public.import_jobs')
    )
  THEN
    ALTER TABLE public.import_jobs
      ADD CONSTRAINT import_jobs_context_required CHECK (
        (
          "type" = 'STUDENTS'
          AND "academic_year_id" IS NOT NULL
          AND "class_id" IS NOT NULL
          AND "marks_sheet_id" IS NULL
        )
        OR (
          "type" = 'MARKS'
          AND "marks_sheet_id" IS NOT NULL
        )
      );
  END IF;
END $$;
