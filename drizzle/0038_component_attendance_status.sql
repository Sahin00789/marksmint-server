-- Evaluation/component-level attendance status.
ALTER TABLE "student_mark_components"
  ADD COLUMN IF NOT EXISTS "status" "mark_entry_status" NOT NULL DEFAULT 'NOT_ENTERED';

-- Backfill component status from the parent row status.
ALTER TABLE "student_mark_components" DISABLE TRIGGER enforce_marksheet_editable_mark_components;
UPDATE "student_mark_components" smc
SET "status" = sm."status"
FROM "student_marks" sm
WHERE sm."school_id" = smc."school_id"
  AND sm."id" = smc."student_mark_id";
ALTER TABLE "student_mark_components" ENABLE TRIGGER enforce_marksheet_editable_mark_components;

ALTER TABLE "student_mark_components"
  ADD CONSTRAINT "student_mark_components_status_marks_consistency"
  CHECK (
    ("status" = 'PRESENT' AND "obtained_marks" IS NOT NULL)
    OR ("status" IN ('ABSENT', 'EXEMPTED') AND "obtained_marks" IS NULL)
    OR ("status" = 'NOT_ENTERED')
  );

-- Validate component status/marks against the component's own status.
CREATE OR REPLACE FUNCTION validate_mark_component()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_config uuid;
  v_component_config uuid;
  v_max numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  SELECT ms.exam_subject_configuration_id
    INTO v_parent_config
    FROM student_marks sm
    JOIN marks_sheets ms
      ON ms.school_id = sm.school_id AND ms.id = sm.marks_sheet_id
    WHERE sm.school_id = NEW.school_id AND sm.id = NEW.student_mark_id;

  IF v_parent_config IS NULL THEN
    RAISE EXCEPTION 'MARK_COMPONENT_PARENT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  SELECT exam_subject_configuration_id, max_marks
    INTO v_component_config, v_max
    FROM assessment_components
    WHERE school_id = NEW.school_id AND id = NEW.assessment_component_id;

  IF v_component_config IS NULL THEN
    RAISE EXCEPTION 'MARK_COMPONENT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_component_config <> v_parent_config THEN
    RAISE EXCEPTION 'MARK_COMPONENT_SUBJECT_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status IN ('ABSENT', 'EXEMPTED') THEN
    IF NEW.obtained_marks IS NOT NULL THEN
      RAISE EXCEPTION 'MARK_COMPONENT_NOT_ALLOWED' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.status = 'PRESENT' AND NEW.obtained_marks IS NULL THEN
    RAISE EXCEPTION 'MARK_COMPONENT_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  -- NOT_ENTERED rows may hold staged marks from a single-evaluation import.
  IF NEW.obtained_marks IS NOT NULL AND NEW.obtained_marks > v_max THEN
    RAISE EXCEPTION 'MARK_COMPONENT_EXCEEDS_MAX' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
