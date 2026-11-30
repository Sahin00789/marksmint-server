-- Migration 0023: Optional subjects can opt out of the result aggregate.
-- The class-subject flag is the source of truth; the exam subject config keeps a
-- snapshot so result calculations remain stable for a configured examination.
ALTER TABLE "class_subjects" ADD COLUMN "count_in_aggregate" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD COLUMN "count_in_aggregate" boolean DEFAULT true NOT NULL;
