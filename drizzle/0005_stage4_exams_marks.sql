CREATE TABLE "assessment_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"exam_subject_configuration_id" uuid NOT NULL,
	"name" text NOT NULL,
	"component_type" "assessment_component_type" NOT NULL,
	"max_marks" numeric(7, 2) NOT NULL,
	"pass_marks" numeric(7, 2),
	"display_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_components_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "assessment_components_name_len" CHECK (char_length("assessment_components"."name") between 1 and 60),
	CONSTRAINT "assessment_components_max_marks_positive" CHECK ("assessment_components"."max_marks" > 0),
	CONSTRAINT "assessment_components_pass_marks_range" CHECK ("assessment_components"."pass_marks" is null or ("assessment_components"."pass_marks" >= 0 and "assessment_components"."pass_marks" <= "assessment_components"."max_marks")),
	CONSTRAINT "assessment_components_display_order_nonneg" CHECK ("assessment_components"."display_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "exam_class_configurations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_class_configurations_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "exam_subject_configurations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"exam_class_configuration_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"full_marks" numeric(7, 2) NOT NULL,
	"pass_marks" numeric(7, 2) NOT NULL,
	"grading_scheme_id" uuid NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"assigned_teacher_id" uuid,
	"display_order" smallint DEFAULT 0 NOT NULL,
	"status" "exam_config_status" DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_subject_configurations_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "exam_subject_configurations_full_marks_positive" CHECK ("exam_subject_configurations"."full_marks" > 0),
	CONSTRAINT "exam_subject_configurations_pass_marks_range" CHECK ("exam_subject_configurations"."pass_marks" >= 0 and "exam_subject_configurations"."pass_marks" <= "exam_subject_configurations"."full_marks"),
	CONSTRAINT "exam_subject_configurations_display_order_nonneg" CHECK ("exam_subject_configurations"."display_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "exam_teacher_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"exam_subject_configuration_id" uuid NOT NULL,
	"teacher_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_teacher_assignments_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "examinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"description" text,
	"status" "examination_status" DEFAULT 'DRAFT' NOT NULL,
	"result_policy_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "examinations_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "examinations_name_len" CHECK (char_length("examinations"."name") between 2 and 120),
	CONSTRAINT "examinations_date_order" CHECK ("examinations"."end_date" >= "examinations"."start_date"),
	CONSTRAINT "examinations_description_len" CHECK ("examinations"."description" is null or char_length("examinations"."description") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "marks_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"marks_sheet_id" uuid NOT NULL,
	"student_mark_id" uuid,
	"actor_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"publication_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marks_corrections_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "marks_corrections_reason_len" CHECK (char_length("marks_corrections"."reason") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "marks_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"exam_subject_configuration_id" uuid NOT NULL,
	"status" "marksheet_status" DEFAULT 'DRAFT' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"rejected_at" timestamp with time zone,
	"rejected_by" uuid,
	"rejection_reason" text,
	"reopened_at" timestamp with time zone,
	"reopened_by" uuid,
	"reopen_reason" text,
	"first_published_at" timestamp with time zone,
	"last_modified_by" uuid,
	"last_modified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marks_sheets_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "marks_sheets_exam_subject_configuration_uq" UNIQUE("exam_subject_configuration_id"),
	CONSTRAINT "marks_sheets_version_positive" CHECK ("marks_sheets"."version" >= 1),
	CONSTRAINT "marks_sheets_rejection_reason_len" CHECK ("marks_sheets"."rejection_reason" is null or char_length("marks_sheets"."rejection_reason") between 3 and 500),
	CONSTRAINT "marks_sheets_reopen_reason_len" CHECK ("marks_sheets"."reopen_reason" is null or char_length("marks_sheets"."reopen_reason") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "student_mark_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"student_mark_id" uuid NOT NULL,
	"assessment_component_id" uuid NOT NULL,
	"obtained_marks" numeric(7, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_mark_components_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "student_mark_components_obtained_nonneg" CHECK ("student_mark_components"."obtained_marks" is null or "student_mark_components"."obtained_marks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "student_marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"marks_sheet_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"status" "mark_entry_status" DEFAULT 'NOT_ENTERED' NOT NULL,
	"total_obtained" numeric(7, 2),
	"note" text,
	"entered_by" uuid,
	"entered_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_marks_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "student_marks_total_nonneg" CHECK ("student_marks"."total_obtained" is null or "student_marks"."total_obtained" >= 0),
	CONSTRAINT "student_marks_status_total_consistency" CHECK (("student_marks"."status" = 'PRESENT' and "student_marks"."total_obtained" is not null) or ("student_marks"."status" <> 'PRESENT' and "student_marks"."total_obtained" is null)),
	CONSTRAINT "student_marks_note_len" CHECK ("student_marks"."note" is null or char_length("student_marks"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "assessment_components" ADD CONSTRAINT "assessment_components_config_fk" FOREIGN KEY ("school_id","exam_subject_configuration_id") REFERENCES "public"."exam_subject_configurations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_class_configurations" ADD CONSTRAINT "exam_class_configurations_exam_fk" FOREIGN KEY ("school_id","examination_id") REFERENCES "public"."examinations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_class_configurations" ADD CONSTRAINT "exam_class_configurations_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_class_config_fk" FOREIGN KEY ("school_id","exam_class_configuration_id") REFERENCES "public"."exam_class_configurations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_grading_scheme_fk" FOREIGN KEY ("school_id","grading_scheme_id") REFERENCES "public"."grading_schemes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_teacher_fk" FOREIGN KEY ("school_id","assigned_teacher_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_subject_configurations" ADD CONSTRAINT "exam_subject_configurations_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_teacher_assignments" ADD CONSTRAINT "exam_teacher_assignments_config_fk" FOREIGN KEY ("school_id","exam_subject_configuration_id") REFERENCES "public"."exam_subject_configurations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_teacher_assignments" ADD CONSTRAINT "exam_teacher_assignments_teacher_fk" FOREIGN KEY ("school_id","teacher_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "exam_teacher_assignments" ADD CONSTRAINT "exam_teacher_assignments_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_result_policy_fk" FOREIGN KEY ("school_id","result_policy_id") REFERENCES "public"."result_policies"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_corrections" ADD CONSTRAINT "marks_corrections_marksheet_fk" FOREIGN KEY ("school_id","marks_sheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_corrections" ADD CONSTRAINT "marks_corrections_student_mark_fk" FOREIGN KEY ("school_id","student_mark_id") REFERENCES "public"."student_marks"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_corrections" ADD CONSTRAINT "marks_corrections_actor_fk" FOREIGN KEY ("school_id","actor_user_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_exam_subject_configuration_fk" FOREIGN KEY ("school_id","exam_subject_configuration_id") REFERENCES "public"."exam_subject_configurations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_submitted_by_fk" FOREIGN KEY ("school_id","submitted_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_verified_by_fk" FOREIGN KEY ("school_id","verified_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_rejected_by_fk" FOREIGN KEY ("school_id","rejected_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_reopened_by_fk" FOREIGN KEY ("school_id","reopened_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_last_modified_by_fk" FOREIGN KEY ("school_id","last_modified_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_mark_components" ADD CONSTRAINT "student_mark_components_student_mark_fk" FOREIGN KEY ("school_id","student_mark_id") REFERENCES "public"."student_marks"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_mark_components" ADD CONSTRAINT "student_mark_components_assessment_component_fk" FOREIGN KEY ("school_id","assessment_component_id") REFERENCES "public"."assessment_components"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_marksheet_fk" FOREIGN KEY ("school_id","marks_sheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_enrollment_fk" FOREIGN KEY ("school_id","enrollment_id") REFERENCES "public"."student_enrollments"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_entered_by_fk" FOREIGN KEY ("school_id","entered_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_components_config_name_uq" ON "assessment_components" USING btree ("school_id","exam_subject_configuration_id","name");
--> statement-breakpoint
CREATE INDEX "assessment_components_config_order_idx" ON "assessment_components" USING btree ("school_id","exam_subject_configuration_id","display_order");
--> statement-breakpoint
CREATE UNIQUE INDEX "exam_class_configurations_exam_class_uq" ON "exam_class_configurations" USING btree ("school_id","examination_id","class_id");
--> statement-breakpoint
CREATE INDEX "exam_class_configurations_exam_idx" ON "exam_class_configurations" USING btree ("school_id","examination_id");
--> statement-breakpoint
CREATE INDEX "exam_class_configurations_class_idx" ON "exam_class_configurations" USING btree ("school_id","class_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "exam_subject_configurations_class_subject_uq" ON "exam_subject_configurations" USING btree ("school_id","exam_class_configuration_id","subject_id");
--> statement-breakpoint
CREATE INDEX "exam_subject_configurations_class_idx" ON "exam_subject_configurations" USING btree ("school_id","exam_class_configuration_id");
--> statement-breakpoint
CREATE INDEX "exam_subject_configurations_year_subject_idx" ON "exam_subject_configurations" USING btree ("school_id","subject_id");
--> statement-breakpoint
CREATE INDEX "exam_subject_configurations_teacher_idx" ON "exam_subject_configurations" USING btree ("school_id","assigned_teacher_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "exam_teacher_assignments_config_teacher_uq" ON "exam_teacher_assignments" USING btree ("school_id","exam_subject_configuration_id","teacher_id");
--> statement-breakpoint
CREATE INDEX "exam_teacher_assignments_teacher_idx" ON "exam_teacher_assignments" USING btree ("school_id","teacher_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "examinations_year_name_uq" ON "examinations" USING btree ("school_id","academic_year_id","name");
--> statement-breakpoint
CREATE INDEX "examinations_school_year_status_idx" ON "examinations" USING btree ("school_id","academic_year_id","status");
--> statement-breakpoint
CREATE INDEX "examinations_school_status_dates_idx" ON "examinations" USING btree ("school_id","status","start_date");
--> statement-breakpoint
CREATE INDEX "marks_corrections_sheet_created_idx" ON "marks_corrections" USING btree ("school_id","marks_sheet_id","created_at");
--> statement-breakpoint
CREATE INDEX "marks_corrections_actor_idx" ON "marks_corrections" USING btree ("school_id","actor_user_id");
--> statement-breakpoint
CREATE INDEX "marks_sheets_school_status_idx" ON "marks_sheets" USING btree ("school_id","status");
--> statement-breakpoint
CREATE INDEX "marks_sheets_school_updated_idx" ON "marks_sheets" USING btree ("school_id","updated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "student_mark_components_mark_component_uq" ON "student_mark_components" USING btree ("school_id","student_mark_id","assessment_component_id");
--> statement-breakpoint
CREATE INDEX "student_mark_components_mark_idx" ON "student_mark_components" USING btree ("school_id","student_mark_id");
--> statement-breakpoint
CREATE INDEX "student_mark_components_component_idx" ON "student_mark_components" USING btree ("school_id","assessment_component_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "student_marks_sheet_enrollment_uq" ON "student_marks" USING btree ("school_id","marks_sheet_id","enrollment_id");
--> statement-breakpoint
CREATE INDEX "student_marks_sheet_status_idx" ON "student_marks" USING btree ("school_id","marks_sheet_id","status");
--> statement-breakpoint
CREATE INDEX "student_marks_sheet_student_idx" ON "student_marks" USING btree ("school_id","marks_sheet_id","student_id");
--> statement-breakpoint
CREATE INDEX "student_marks_enrollment_idx" ON "student_marks" USING btree ("school_id","enrollment_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_marksheet_editable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_school_id uuid;
  v_marks_sheet_id uuid;
  v_sheet_status text;
BEGIN
  IF coalesce(current_setting('app.correction_mode', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_TABLE_NAME = 'student_marks' THEN
    v_school_id := coalesce(NEW.school_id, OLD.school_id);
    v_marks_sheet_id := coalesce(NEW.marks_sheet_id, OLD.marks_sheet_id);
  ELSE
    SELECT sm.school_id, sm.marks_sheet_id
      INTO v_school_id, v_marks_sheet_id
      FROM student_marks sm
      WHERE sm.id = coalesce(NEW.student_mark_id, OLD.student_mark_id);
  END IF;

  SELECT status::text INTO v_sheet_status
    FROM marks_sheets
    WHERE school_id = v_school_id AND id = v_marks_sheet_id;

  IF v_sheet_status IS NULL THEN
    RAISE EXCEPTION 'MARKSHEET_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_sheet_status NOT IN ('DRAFT', 'REJECTED') THEN
    RAISE EXCEPTION 'MARKSHEET_NOT_EDITABLE' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION validate_student_mark()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_enrollment_class uuid;
  v_enrollment_year uuid;
  v_enrollment_student uuid;
  v_exam_class uuid;
  v_exam_year uuid;
BEGIN
  SELECT class_id, academic_year_id, student_id
    INTO v_enrollment_class, v_enrollment_year, v_enrollment_student
    FROM student_enrollments
    WHERE school_id = NEW.school_id AND id = NEW.enrollment_id;

  IF v_enrollment_class IS NULL THEN
    RAISE EXCEPTION 'MARK_ENROLLMENT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_enrollment_student <> NEW.student_id THEN
    RAISE EXCEPTION 'MARK_STUDENT_ENROLLMENT_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  SELECT ecc.class_id, ex.academic_year_id
    INTO v_exam_class, v_exam_year
    FROM marks_sheets ms
    JOIN exam_subject_configurations esc
      ON esc.school_id = ms.school_id AND esc.id = ms.exam_subject_configuration_id
    JOIN exam_class_configurations ecc
      ON ecc.school_id = esc.school_id AND ecc.id = esc.exam_class_configuration_id
    JOIN examinations ex
      ON ex.school_id = ecc.school_id AND ex.id = ecc.examination_id
    WHERE ms.school_id = NEW.school_id AND ms.id = NEW.marks_sheet_id;

  IF v_exam_class IS NULL THEN
    RAISE EXCEPTION 'MARK_MARKSHEET_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_exam_class <> v_enrollment_class OR v_exam_year <> v_enrollment_year THEN
    RAISE EXCEPTION 'MARK_ENROLLMENT_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION validate_mark_component()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_status text;
  v_parent_config uuid;
  v_component_config uuid;
  v_max numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  SELECT sm.status::text, ms.exam_subject_configuration_id
    INTO v_parent_status, v_parent_config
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

  IF v_parent_status = 'PRESENT' THEN
    IF NEW.obtained_marks IS NULL THEN
      RAISE EXCEPTION 'MARK_COMPONENT_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.obtained_marks > v_max THEN
      RAISE EXCEPTION 'MARK_COMPONENT_EXCEEDS_MAX' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.obtained_marks IS NOT NULL THEN
    RAISE EXCEPTION 'MARK_COMPONENT_NOT_ALLOWED' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION validate_marksheet_full_marks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_config_id uuid;
  v_school_id uuid;
  v_full_marks numeric;
  v_count integer;
  v_component_total numeric;
BEGIN
  v_school_id := coalesce(NEW.school_id, OLD.school_id);
  v_config_id := coalesce(NEW.exam_subject_configuration_id, OLD.exam_subject_configuration_id);

  SELECT full_marks INTO v_full_marks
    FROM exam_subject_configurations
    WHERE school_id = v_school_id AND id = v_config_id;

  IF v_full_marks IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*), coalesce(sum(max_marks), 0)
    INTO v_count, v_component_total
    FROM assessment_components
    WHERE school_id = v_school_id AND exam_subject_configuration_id = v_config_id;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'ASSESSMENT_COMPONENTS_REQUIRED' USING ERRCODE = 'P0001';
  END IF;
  IF v_component_total <> v_full_marks THEN
    RAISE EXCEPTION 'ASSESSMENT_COMPONENT_TOTAL_MISMATCH: components % full marks %',
      v_component_total, v_full_marks USING ERRCODE = 'P0001';
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION assert_teacher_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_role text;
  v_status text;
BEGIN
  SELECT role::text, status::text INTO v_role, v_status
    FROM users
    WHERE school_id = NEW.school_id AND id = NEW.teacher_id;

  IF v_role IS DISTINCT FROM 'TEACHER' OR v_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'TEACHER_ROLE_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER enforce_marksheet_editable_student_marks
BEFORE INSERT OR UPDATE OR DELETE ON student_marks
FOR EACH ROW EXECUTE FUNCTION enforce_marksheet_editable();
--> statement-breakpoint
CREATE TRIGGER enforce_marksheet_editable_mark_components
BEFORE INSERT OR UPDATE OR DELETE ON student_mark_components
FOR EACH ROW EXECUTE FUNCTION enforce_marksheet_editable();
--> statement-breakpoint
CREATE TRIGGER validate_student_mark_enrollment
BEFORE INSERT OR UPDATE ON student_marks
FOR EACH ROW EXECUTE FUNCTION validate_student_mark();
--> statement-breakpoint
CREATE TRIGGER validate_mark_component_values
BEFORE INSERT OR UPDATE ON student_mark_components
FOR EACH ROW EXECUTE FUNCTION validate_mark_component();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assessment_components_full_marks_check
AFTER INSERT OR UPDATE OR DELETE ON assessment_components
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION validate_marksheet_full_marks();
--> statement-breakpoint
CREATE TRIGGER assert_exam_teacher_role
BEFORE INSERT OR UPDATE ON exam_teacher_assignments
FOR EACH ROW EXECUTE FUNCTION assert_teacher_role();
--> statement-breakpoint
CREATE TRIGGER examinations_set_updated_at
BEFORE UPDATE ON examinations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER exam_subject_configurations_set_updated_at
BEFORE UPDATE ON exam_subject_configurations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER marks_sheets_set_updated_at
BEFORE UPDATE ON marks_sheets
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER student_marks_set_updated_at
BEFORE UPDATE ON student_marks
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER student_mark_components_set_updated_at
BEFORE UPDATE ON student_mark_components
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
