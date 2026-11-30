-- Examination dates now come from the assessment schedule
-- (assessment_components.exam_date), with the academic year as fallback.
DROP INDEX IF EXISTS "examinations_school_status_dates_idx";--> statement-breakpoint
ALTER TABLE "examinations" DROP CONSTRAINT IF EXISTS "examinations_date_order";--> statement-breakpoint
ALTER TABLE "examinations" DROP COLUMN IF EXISTS "start_date";--> statement-breakpoint
ALTER TABLE "examinations" DROP COLUMN IF EXISTS "end_date";--> statement-breakpoint
CREATE INDEX "examinations_school_status_idx" ON "examinations" USING btree ("school_id","status");
