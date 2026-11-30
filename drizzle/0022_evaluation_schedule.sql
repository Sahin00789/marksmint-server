-- Evaluation full marks and schedule belong to each exam subject, not to the exam.
-- The exam keeps only the list of enabled evaluation types. Each assessment component
-- row becomes one enabled evaluation type for one subject, with its own marks and window.
ALTER TABLE "assessment_components" ADD COLUMN "exam_date" date;--> statement-breakpoint
ALTER TABLE "assessment_components" ADD COLUMN "start_time" time;--> statement-breakpoint
ALTER TABLE "assessment_components" ADD COLUMN "end_time" time;--> statement-breakpoint
ALTER TABLE "assessment_components" ADD CONSTRAINT "assessment_components_time_order" CHECK (("end_time" is null or "start_time" is null or "end_time" > "start_time"));--> statement-breakpoint
CREATE INDEX "assessment_components_exam_date_idx" ON "assessment_components" USING btree ("exam_date");--> statement-breakpoint

-- Preserve existing configuration before the old columns are removed.
UPDATE "assessment_components" AS ac
SET "exam_date" = coalesce(esc."exam_date", ee."exam_date"),
    "start_time" = coalesce(esc."start_time", ee."start_time"),
    "end_time" = coalesce(esc."end_time", ee."end_time")
FROM "exam_subject_configurations" esc
JOIN "exam_class_configurations" ecc
  ON ecc."school_id" = esc."school_id" AND ecc."id" = esc."exam_class_configuration_id"
JOIN "exam_evaluations" ee
  ON ee."school_id" = esc."school_id" AND ee."examination_id" = ecc."examination_id"
WHERE ac."exam_subject_configuration_id" = esc."id"
  AND ac."component_type"::text = ee."evaluation_type"::text;--> statement-breakpoint

UPDATE "assessment_components" AS ac
SET "exam_date" = esc."exam_date",
    "start_time" = esc."start_time",
    "end_time" = esc."end_time"
FROM "exam_subject_configurations" esc
WHERE ac."exam_subject_configuration_id" = esc."id"
  AND ac."exam_date" is null
  AND esc."exam_date" is not null;--> statement-breakpoint

-- Exam-level evaluation types no longer own marks or a schedule.
ALTER TABLE "exam_evaluations" DROP CONSTRAINT IF EXISTS "exam_evaluations_full_marks_positive";--> statement-breakpoint
ALTER TABLE "exam_evaluations" DROP CONSTRAINT IF EXISTS "exam_evaluations_time_order";--> statement-breakpoint
DROP INDEX IF EXISTS "exam_evaluations_date_idx";--> statement-breakpoint
ALTER TABLE "exam_evaluations" DROP COLUMN IF EXISTS "full_marks";--> statement-breakpoint
ALTER TABLE "exam_evaluations" DROP COLUMN IF EXISTS "exam_date";--> statement-breakpoint
ALTER TABLE "exam_evaluations" DROP COLUMN IF EXISTS "start_time";--> statement-breakpoint
ALTER TABLE "exam_evaluations" DROP COLUMN IF EXISTS "end_time";--> statement-breakpoint

-- Subject-level schedule is now derived from its evaluation rows.
ALTER TABLE "exam_subject_configurations" DROP CONSTRAINT IF EXISTS "exam_subject_configurations_time_order";--> statement-breakpoint
DROP INDEX IF EXISTS "exam_subject_configurations_exam_date_idx";--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" DROP COLUMN IF EXISTS "exam_date";--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" DROP COLUMN IF EXISTS "start_time";--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" DROP COLUMN IF EXISTS "end_time";--> statement-breakpoint
