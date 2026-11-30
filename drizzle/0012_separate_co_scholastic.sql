-- Migration 0012: Make co-curricular activities a first-class, separate domain.
-- Subjects no longer carry a category; activities own their catalogue and class links.
CREATE TABLE "co_scholastic_activities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE restrict,
  "name" text NOT NULL,
  "code" text NOT NULL,
  "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "co_scholastic_activities_school_id_id_uq" UNIQUE ("school_id", "id"),
  CONSTRAINT "co_scholastic_activities_name_len" CHECK (char_length("name") between 1 and 80),
  CONSTRAINT "co_scholastic_activities_code_len" CHECK (char_length("code") between 1 and 20),
  CONSTRAINT "co_scholastic_activities_code_upper" CHECK ("code" = upper("code")),
  CONSTRAINT "co_scholastic_activities_created_by_fk" FOREIGN KEY ("school_id", "created_by") REFERENCES "users"("school_id", "id") ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX "co_scholastic_activities_school_code_uq" ON "co_scholastic_activities" ("school_id", "code");--> statement-breakpoint
CREATE UNIQUE INDEX "co_scholastic_activities_school_name_uq" ON "co_scholastic_activities" ("school_id", "name");--> statement-breakpoint
CREATE INDEX "co_scholastic_activities_school_status_idx" ON "co_scholastic_activities" ("school_id", "status");--> statement-breakpoint

CREATE TABLE "class_co_scholastic_activities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL,
  "academic_year_id" uuid NOT NULL,
  "class_id" uuid NOT NULL,
  "activity_id" uuid NOT NULL,
  "display_order" smallint NOT NULL DEFAULT 0,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "class_co_scholastic_activities_school_id_id_uq" UNIQUE ("school_id", "id"),
  CONSTRAINT "class_co_activities_display_order_nonneg" CHECK ("display_order" >= 0),
  CONSTRAINT "class_co_activities_academic_year_fk" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "class_co_activities_class_fk" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "class_co_activities_activity_fk" FOREIGN KEY ("school_id", "activity_id") REFERENCES "co_scholastic_activities"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "class_co_activities_created_by_fk" FOREIGN KEY ("school_id", "created_by") REFERENCES "users"("school_id", "id") ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX "class_co_activities_year_class_activity_uq" ON "class_co_scholastic_activities" ("school_id", "academic_year_id", "class_id", "activity_id");--> statement-breakpoint
CREATE INDEX "class_co_activities_school_year_class_idx" ON "class_co_scholastic_activities" ("school_id", "academic_year_id", "class_id");--> statement-breakpoint

-- Preserve any legacy co-scholastic catalogue rows created by the old category model.
INSERT INTO "co_scholastic_activities" ("school_id", "name", "code", "status", "created_by", "created_at", "updated_at")
SELECT "school_id", "name", "code", "status", "created_by", "created_at", "updated_at"
FROM "subjects"
WHERE "category" = 'CO_SCHOLASTIC';--> statement-breakpoint

-- Move their class links out of the academic curriculum before dropping the category.
INSERT INTO "class_co_scholastic_activities" ("school_id", "academic_year_id", "class_id", "activity_id", "display_order", "created_by", "created_at")
SELECT cs."school_id", cs."academic_year_id", cs."class_id", a."id", cs."display_order", cs."created_by", cs."created_at"
FROM "class_subjects" cs
INNER JOIN "subjects" s ON s."school_id" = cs."school_id" AND s."id" = cs."subject_id"
INNER JOIN "co_scholastic_activities" a ON a."school_id" = s."school_id" AND a."code" = s."code"
WHERE s."category" = 'CO_SCHOLASTIC';--> statement-breakpoint

DELETE FROM "class_subjects"
WHERE "subject_id" IN (SELECT "id" FROM "subjects" WHERE "category" = 'CO_SCHOLASTIC');--> statement-breakpoint

-- Legacy rows stay as archived academic subjects so historical snapshots and
-- audit references remain intact; they are no longer class curriculum candidates.
UPDATE "subjects" SET "status" = 'ARCHIVED' WHERE "category" = 'CO_SCHOLASTIC';--> statement-breakpoint

DROP INDEX "subjects_school_category_idx";--> statement-breakpoint
ALTER TABLE "subjects" DROP COLUMN "category";--> statement-breakpoint
DROP TYPE "subject_category";