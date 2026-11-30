-- Full marks live on the evaluation rows (assessment_components.max_marks) and
-- are derived as their sum; pass/fail comes from the grading scheme bands.
-- Neither table stores pass marks, and subject configurations no longer store
-- a duplicated full marks column.

DROP TRIGGER IF EXISTS "assessment_components_full_marks_check" ON "public"."assessment_components";
DROP FUNCTION IF EXISTS "public"."validate_marksheet_full_marks"();

ALTER TABLE "public"."exam_subject_configurations"
  DROP CONSTRAINT IF EXISTS "exam_subject_configurations_pass_marks_range",
  DROP CONSTRAINT IF EXISTS "exam_subject_configurations_full_marks_positive",
  DROP COLUMN IF EXISTS "pass_marks",
  DROP COLUMN IF EXISTS "full_marks";

ALTER TABLE "public"."assessment_components"
  DROP CONSTRAINT IF EXISTS "assessment_components_pass_marks_range",
  DROP COLUMN IF EXISTS "pass_marks";

-- The deferred check now only guarantees that a configured subject has at
-- least one evaluation. The component sum IS the subject full marks, so there
-- is nothing left to compare it against.
CREATE OR REPLACE FUNCTION validate_marksheet_components()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_school_id uuid;
  v_config_id uuid;
  v_count integer;
BEGIN
  v_school_id := coalesce(NEW.school_id, OLD.school_id);
  v_config_id := coalesce(NEW.exam_subject_configuration_id, OLD.exam_subject_configuration_id);

  SELECT count(*) INTO v_count
    FROM assessment_components
    WHERE school_id = v_school_id AND exam_subject_configuration_id = v_config_id;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'ASSESSMENT_COMPONENTS_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER assessment_components_required_check
AFTER INSERT OR UPDATE OR DELETE ON assessment_components
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION validate_marksheet_components();
