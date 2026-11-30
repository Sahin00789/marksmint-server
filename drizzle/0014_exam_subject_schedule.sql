-- Migration 0014: Optional subject-wise exam schedule on each exam subject configuration.
ALTER TABLE "exam_subject_configurations" ADD COLUMN "exam_date" date;--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD COLUMN "start_time" time;--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD COLUMN "end_time" time;--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_time_order" CHECK (("start_time" is null or "end_time" is null or "end_time" > "start_time"));--> statement-breakpoint
CREATE INDEX "exam_subject_configurations_exam_date_idx" ON "exam_subject_configurations" USING btree ("exam_date");
