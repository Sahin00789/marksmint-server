-- Migration 0011: Separate co-curricular activities from the academic curriculum.
-- Co-scholastic subjects are managed in their own area and never feed marks or results.
CREATE TYPE "subject_category" AS ENUM('SCHOLASTIC', 'CO_SCHOLASTIC');--> statement-breakpoint
ALTER TABLE "subjects" ADD COLUMN "category" "subject_category" DEFAULT 'SCHOLASTIC' NOT NULL;--> statement-breakpoint
CREATE INDEX "subjects_school_category_idx" ON "subjects" ("school_id", "category");
