-- Remove student enrollments. Current class placement moves onto the student
-- row; marks, optional-subject registrations, and result snapshots reference
-- students directly. Existing active enrollments are backfilled first.

ALTER TABLE "public"."students"
  ADD COLUMN "academic_year_id" uuid,
  ADD COLUMN "class_id" uuid,
  ADD COLUMN "roll_number" text;
--> statement-breakpoint

UPDATE "public"."students" AS s
SET
  "academic_year_id" = active."academic_year_id",
  "class_id" = active."class_id",
  "roll_number" = active."roll_number"
FROM (
  SELECT DISTINCT ON (se."student_id")
    se."school_id",
    se."student_id",
    se."academic_year_id",
    se."class_id",
    se."roll_number"
  FROM "public"."student_enrollments" AS se
  JOIN "public"."academic_years" AS ay
    ON ay."school_id" = se."school_id"
   AND ay."id" = se."academic_year_id"
  WHERE se."status" = 'ACTIVE'
  ORDER BY se."student_id", ay."start_date" DESC, se."created_at" DESC
) AS active
WHERE s."school_id" = active."school_id"
  AND s."id" = active."student_id";
--> statement-breakpoint

ALTER TABLE "public"."students"
  ADD CONSTRAINT "students_academic_year_fk"
    FOREIGN KEY ("school_id", "academic_year_id")
    REFERENCES "public"."academic_years"("school_id", "id")
    ON DELETE restrict ON UPDATE no action,
  ADD CONSTRAINT "students_class_fk"
    FOREIGN KEY ("school_id", "class_id")
    REFERENCES "public"."classes"("school_id", "id")
    ON DELETE restrict ON UPDATE no action,
  ADD CONSTRAINT "students_placement_shape" CHECK (
    ("academic_year_id" IS NULL AND "class_id" IS NULL)
    OR ("academic_year_id" IS NOT NULL AND "class_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "students_roll_len" CHECK (
    "roll_number" IS NULL OR char_length("roll_number") BETWEEN 1 AND 20
  ),
  ADD CONSTRAINT "students_roll_regex" CHECK (
    "roll_number" IS NULL
    OR "roll_number" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$'
  );
--> statement-breakpoint

CREATE INDEX "students_school_year_class_status_idx"
  ON "public"."students" ("school_id", "academic_year_id", "class_id", "status");
--> statement-breakpoint

CREATE UNIQUE INDEX "students_class_roll_uq"
  ON "public"."students" ("school_id", "academic_year_id", "class_id", "roll_number")
  WHERE "academic_year_id" IS NOT NULL
    AND "class_id" IS NOT NULL
    AND "roll_number" IS NOT NULL;
--> statement-breakpoint

-- Optional-subject registrations now belong to the student for a year/class.
ALTER TABLE "public"."student_subject_registrations"
  ADD COLUMN "academic_year_id" uuid,
  ADD COLUMN "class_id" uuid;
--> statement-breakpoint

UPDATE "public"."student_subject_registrations" AS ssr
SET
  "academic_year_id" = se."academic_year_id",
  "class_id" = se."class_id"
FROM "public"."student_enrollments" AS se
WHERE ssr."school_id" = se."school_id"
  AND ssr."enrollment_id" = se."id";
--> statement-breakpoint

-- A student could have two enrollments in the same year (transfer history), so
-- collapse duplicate subject choices before adding the new uniqueness rule.
DO $$
DECLARE
  target RECORD;
  keeper uuid;
BEGIN
  FOR target IN
    SELECT
      "school_id",
      "student_id",
      "academic_year_id",
      "subject_id",
      array_agg("id" ORDER BY ("status" = 'ACTIVE') DESC, "updated_at" DESC, "id") AS ids
    FROM "public"."student_subject_registrations"
    GROUP BY "school_id", "student_id", "academic_year_id", "subject_id"
    HAVING count(*) > 1
  LOOP
    keeper := target.ids[1];

    DELETE FROM "public"."student_subject_registrations" AS registration
    USING unnest(target.ids[2:]) AS duplicate("id")
    WHERE registration."id" = duplicate."id";
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE "public"."student_subject_registrations"
  ALTER COLUMN "academic_year_id" SET NOT NULL,
  ALTER COLUMN "class_id" SET NOT NULL,
  DROP CONSTRAINT IF EXISTS "student_subject_registrations_enrollment_subject_uq",
  DROP CONSTRAINT IF EXISTS "student_subject_registrations_enrollment_fk",
  DROP COLUMN IF EXISTS "enrollment_id",
  ADD CONSTRAINT "student_subject_registrations_student_subject_uq"
    UNIQUE ("school_id", "student_id", "academic_year_id", "subject_id"),
  ADD CONSTRAINT "student_subject_registrations_academic_year_fk"
    FOREIGN KEY ("school_id", "academic_year_id")
    REFERENCES "public"."academic_years"("school_id", "id")
    ON DELETE restrict ON UPDATE no action,
  ADD CONSTRAINT "student_subject_registrations_class_fk"
    FOREIGN KEY ("school_id", "class_id")
    REFERENCES "public"."classes"("school_id", "id")
    ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."student_subject_registrations_enrollment_status_idx";
--> statement-breakpoint

CREATE INDEX "student_subject_registrations_student_status_idx"
  ON "public"."student_subject_registrations" ("school_id", "student_id", "status");
--> statement-breakpoint

CREATE INDEX "student_subject_registrations_class_status_idx"
  ON "public"."student_subject_registrations" ("school_id", "academic_year_id", "class_id", "status");
--> statement-breakpoint

-- Marks belong to students directly. Merge any duplicate rows that existed
-- because a student had more than one enrollment in the same marksheet.
ALTER TABLE "public"."student_marks"
  DROP CONSTRAINT IF EXISTS "student_marks_enrollment_fk";
--> statement-breakpoint

ALTER TABLE "public"."student_marks"
  DISABLE TRIGGER "enforce_marksheet_editable_student_marks";
--> statement-breakpoint

ALTER TABLE "public"."student_mark_components"
  DISABLE TRIGGER "enforce_marksheet_editable_mark_components";
--> statement-breakpoint

DO $$
DECLARE
  target RECORD;
  keeper uuid;
BEGIN
  FOR target IN
    SELECT
      "school_id",
      "marks_sheet_id",
      "student_id",
      array_agg("id" ORDER BY "updated_at" DESC, "id") AS ids
    FROM "public"."student_marks"
    GROUP BY "school_id", "marks_sheet_id", "student_id"
    HAVING count(*) > 1
  LOOP
    keeper := target.ids[1];

    DELETE FROM "public"."student_mark_components" AS c
    USING unnest(target.ids[2:]) AS duplicate("id")
    WHERE c."student_mark_id" = duplicate."id"
      AND EXISTS (
        SELECT 1
        FROM "public"."student_mark_components" AS kept
        WHERE kept."school_id" = c."school_id"
          AND kept."student_mark_id" = keeper
          AND kept."assessment_component_id" = c."assessment_component_id"
      );

    UPDATE "public"."student_mark_components" AS c
    SET "student_mark_id" = keeper
    FROM unnest(target.ids[2:]) AS duplicate("id")
    WHERE c."student_mark_id" = duplicate."id";

    UPDATE "public"."marks_corrections" AS mc
    SET "student_mark_id" = keeper
    FROM unnest(target.ids[2:]) AS duplicate("id")
    WHERE mc."student_mark_id" = duplicate."id";

    DELETE FROM "public"."student_marks" AS sm
    USING unnest(target.ids[2:]) AS duplicate("id")
    WHERE sm."id" = duplicate."id";
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE "public"."student_marks"
  ENABLE TRIGGER "enforce_marksheet_editable_student_marks";
--> statement-breakpoint

ALTER TABLE "public"."student_mark_components"
  ENABLE TRIGGER "enforce_marksheet_editable_mark_components";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."student_marks_sheet_enrollment_uq";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."student_marks_enrollment_idx";
--> statement-breakpoint

ALTER TABLE "public"."student_marks"
  DROP COLUMN IF EXISTS "enrollment_id";
--> statement-breakpoint

CREATE UNIQUE INDEX "student_marks_sheet_student_uq"
  ON "public"."student_marks" ("school_id", "marks_sheet_id", "student_id");
--> statement-breakpoint

-- Published snapshots reference students directly.
ALTER TABLE "public"."published_result_snapshots"
  DROP CONSTRAINT IF EXISTS "published_result_snapshots_enrollment_fk";
--> statement-breakpoint

ALTER TABLE "public"."published_result_snapshots"
  DISABLE TRIGGER "published_result_snapshots_immutable";
--> statement-breakpoint

DO $$
DECLARE
  target RECORD;
  keeper uuid;
BEGIN
  FOR target IN
    SELECT
      "school_id",
      "snapshot_version_id",
      "student_id",
      array_agg("id" ORDER BY "created_at" DESC, "id") AS ids
    FROM "public"."published_result_snapshots"
    GROUP BY "school_id", "snapshot_version_id", "student_id"
    HAVING count(*) > 1
  LOOP
    keeper := target.ids[1];

    UPDATE "public"."result_download_tokens" AS token
    SET "published_result_snapshot_id" = keeper
    FROM unnest(target.ids[2:]) AS duplicate("id")
    WHERE token."published_result_snapshot_id" = duplicate."id";

    DELETE FROM "public"."published_result_snapshots" AS snapshot
    USING unnest(target.ids[2:]) AS duplicate("id")
    WHERE snapshot."id" = duplicate."id";
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE "public"."published_result_snapshots"
  ENABLE TRIGGER "published_result_snapshots_immutable";
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."published_result_snapshots_version_enrollment_uq";
--> statement-breakpoint

ALTER TABLE "public"."published_result_snapshots"
  DROP COLUMN IF EXISTS "enrollment_id";
--> statement-breakpoint

CREATE UNIQUE INDEX "published_result_snapshots_version_student_uq"
  ON "public"."published_result_snapshots" ("school_id", "snapshot_version_id", "student_id");
--> statement-breakpoint

-- Validate marks against the student's current placement.
CREATE OR REPLACE FUNCTION "public"."validate_student_mark"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_student_class uuid;
  v_student_year uuid;
  v_exam_class uuid;
  v_exam_year uuid;
BEGIN
  SELECT "class_id", "academic_year_id"
    INTO v_student_class, v_student_year
    FROM "public"."students"
    WHERE "school_id" = NEW."school_id" AND "id" = NEW."student_id";

  IF v_student_class IS NULL THEN
    RAISE EXCEPTION 'MARK_STUDENT_NOT_PLACED' USING ERRCODE = 'P0001';
  END IF;

  SELECT ecc."class_id", ex."academic_year_id"
    INTO v_exam_class, v_exam_year
    FROM "public"."marks_sheets" AS ms
    JOIN "public"."exam_subject_configurations" AS esc
      ON esc."school_id" = ms."school_id"
     AND esc."id" = ms."exam_subject_configuration_id"
    JOIN "public"."exam_class_configurations" AS ecc
      ON ecc."school_id" = esc."school_id"
     AND ecc."id" = esc."exam_class_configuration_id"
    JOIN "public"."examinations" AS ex
      ON ex."school_id" = ecc."school_id"
     AND ex."id" = ecc."examination_id"
    WHERE ms."school_id" = NEW."school_id"
      AND ms."id" = NEW."marks_sheet_id";

  IF v_exam_class IS NULL THEN
    RAISE EXCEPTION 'MARK_MARKSHEET_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF v_exam_class <> v_student_class OR v_exam_year <> v_student_year THEN
    RAISE EXCEPTION 'MARK_STUDENT_PLACEMENT_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "validate_student_mark_enrollment" ON "public"."student_marks";
--> statement-breakpoint

CREATE TRIGGER "validate_student_mark_placement"
  BEFORE INSERT OR UPDATE ON "public"."student_marks"
  FOR EACH ROW EXECUTE FUNCTION "public"."validate_student_mark"();
--> statement-breakpoint

DROP TABLE IF EXISTS "public"."student_enrollments" CASCADE;
--> statement-breakpoint

DROP TYPE IF EXISTS "public"."enrollment_status";
