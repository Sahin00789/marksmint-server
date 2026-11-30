CREATE TABLE "class_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"display_order" smallint DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_subjects_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "class_subjects_display_order_nonneg" CHECK ("class_subjects"."display_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"level" smallint NOT NULL,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classes_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "classes_name_len" CHECK (char_length("classes"."name") between 1 and 60),
	CONSTRAINT "classes_level_positive" CHECK ("classes"."level" > 0)
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subjects_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "subjects_name_len" CHECK (char_length("subjects"."name") between 1 and 80),
	CONSTRAINT "subjects_code_len" CHECK (char_length("subjects"."code") between 1 and 20),
	CONSTRAINT "subjects_code_upper" CHECK ("subjects"."code" = upper("subjects"."code"))
);
--> statement-breakpoint
CREATE TABLE "students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"admission_number" text NOT NULL,
	"full_name" text NOT NULL,
	"date_of_birth" date NOT NULL,
	"gender" "gender" NOT NULL,
	"guardian_name" text NOT NULL,
	"guardian_mobile" text,
	"email" text,
	"address" text,
	"status" "student_status" DEFAULT 'ACTIVE' NOT NULL,
	"deactivated_at" timestamp with time zone,
	"deactivation_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "students_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "students_admission_len" CHECK (char_length("students"."admission_number") between 1 and 40),
	CONSTRAINT "students_full_name_len" CHECK (char_length("students"."full_name") between 2 and 120),
	CONSTRAINT "students_guardian_name_len" CHECK (char_length("students"."guardian_name") between 2 and 120),
	CONSTRAINT "students_dob_after_min" CHECK ("students"."date_of_birth" > DATE '1900-01-01'),
	CONSTRAINT "students_guardian_mobile_format" CHECK ("students"."guardian_mobile" is null or "students"."guardian_mobile" ~ '^\+?[0-9 -]{6,20}$'),
	CONSTRAINT "students_email_lower" CHECK ("students"."email" is null or "students"."email" = lower("students"."email"))
);
--> statement-breakpoint
CREATE TABLE "student_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"roll_number" text NOT NULL,
	"status" "enrollment_status" DEFAULT 'ACTIVE' NOT NULL,
	"enrolled_on" date NOT NULL,
	"exited_on" date,
	"exit_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_enrollments_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "student_enrollments_roll_len" CHECK (char_length("student_enrollments"."roll_number") between 1 and 20),
	CONSTRAINT "student_enrollments_roll_regex" CHECK ("student_enrollments"."roll_number" ~ '^[A-Za-z0-9][A-Za-z0-9/_-]{0,19}$'),
	CONSTRAINT "student_enrollments_exit_after_enrol" CHECK ("student_enrollments"."exited_on" is null or "student_enrollments"."exited_on" >= "student_enrollments"."enrolled_on")
);
--> statement-breakpoint
CREATE TABLE "student_subject_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"status" "student_subject_status" DEFAULT 'ACTIVE' NOT NULL,
	"registered_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_subject_registrations_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "student_subject_registrations_enrollment_subject_uq" UNIQUE("school_id","enrollment_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "promotion_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"from_academic_year_id" uuid NOT NULL,
	"to_academic_year_id" uuid NOT NULL,
	"status" "promotion_status" DEFAULT 'PENDING' NOT NULL,
	"mapping" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "promotion_runs_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "school_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"type" "holiday_type" DEFAULT 'HOLIDAY' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_holidays_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "school_holidays_date_order" CHECK ("school_holidays"."end_date" >= "school_holidays"."start_date"),
	CONSTRAINT "school_holidays_name_len" CHECK (char_length("school_holidays"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "class_attendance_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"teacher_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"is_active" boolean DEFAULT true NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	CONSTRAINT "class_attendance_assignments_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "class_attendance_assignments_date_order" CHECK ("class_attendance_assignments"."effective_to" is null or "class_attendance_assignments"."effective_to" >= "class_attendance_assignments"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "teacher_subject_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"teacher_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	CONSTRAINT "teacher_subject_assignments_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_subject_registrations" ADD CONSTRAINT "student_subject_registrations_enrollment_fk" FOREIGN KEY ("school_id","enrollment_id") REFERENCES "public"."student_enrollments"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_subject_registrations" ADD CONSTRAINT "student_subject_registrations_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_subject_registrations" ADD CONSTRAINT "student_subject_registrations_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "student_subject_registrations" ADD CONSTRAINT "student_subject_registrations_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_from_year_fk" FOREIGN KEY ("school_id","from_academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_to_year_fk" FOREIGN KEY ("school_id","to_academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "school_holidays" ADD CONSTRAINT "school_holidays_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "school_holidays" ADD CONSTRAINT "school_holidays_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_attendance_assignments" ADD CONSTRAINT "class_attendance_assignments_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_attendance_assignments" ADD CONSTRAINT "class_attendance_assignments_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_attendance_assignments" ADD CONSTRAINT "class_attendance_assignments_teacher_fk" FOREIGN KEY ("school_id","teacher_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_attendance_assignments" ADD CONSTRAINT "class_attendance_assignments_assigned_by_fk" FOREIGN KEY ("school_id","assigned_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_attendance_assignments" ADD CONSTRAINT "class_attendance_assignments_revoked_by_fk" FOREIGN KEY ("school_id","revoked_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_teacher_fk" FOREIGN KEY ("school_id","teacher_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_assigned_by_fk" FOREIGN KEY ("school_id","assigned_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "teacher_subject_assignments" ADD CONSTRAINT "teacher_subject_assignments_revoked_by_fk" FOREIGN KEY ("school_id","revoked_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "class_subjects_year_class_subject_uq" ON "class_subjects" USING btree ("school_id","academic_year_id","class_id","subject_id");
--> statement-breakpoint
CREATE INDEX "class_subjects_school_year_class_idx" ON "class_subjects" USING btree ("school_id","academic_year_id","class_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "classes_school_name_uq" ON "classes" USING btree ("school_id","name");
--> statement-breakpoint
CREATE UNIQUE INDEX "classes_school_level_uq" ON "classes" USING btree ("school_id","level");
--> statement-breakpoint
CREATE INDEX "classes_school_status_level_idx" ON "classes" USING btree ("school_id","status","level");
--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_school_code_uq" ON "subjects" USING btree ("school_id","code");
--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_school_name_uq" ON "subjects" USING btree ("school_id","name");
--> statement-breakpoint
CREATE INDEX "subjects_school_status_idx" ON "subjects" USING btree ("school_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX "students_school_admission_uq" ON "students" USING btree ("school_id","admission_number");
--> statement-breakpoint
CREATE INDEX "students_school_status_name_idx" ON "students" USING btree ("school_id","status","full_name");
--> statement-breakpoint
CREATE UNIQUE INDEX "student_enrollments_class_roll_uq" ON "student_enrollments" USING btree ("school_id","academic_year_id","class_id","roll_number");
--> statement-breakpoint
CREATE UNIQUE INDEX "student_enrollments_one_active_per_year_uq" ON "student_enrollments" USING btree ("student_id","academic_year_id") WHERE "student_enrollments"."status" = 'ACTIVE';
--> statement-breakpoint
CREATE INDEX "student_enrollments_school_year_class_status_idx" ON "student_enrollments" USING btree ("school_id","academic_year_id","class_id","status");
--> statement-breakpoint
CREATE INDEX "student_enrollments_school_student_idx" ON "student_enrollments" USING btree ("school_id","student_id");
--> statement-breakpoint
CREATE INDEX "student_subject_registrations_enrollment_status_idx" ON "student_subject_registrations" USING btree ("school_id","enrollment_id","status");
--> statement-breakpoint
CREATE INDEX "student_subject_registrations_subject_status_idx" ON "student_subject_registrations" USING btree ("school_id","subject_id","status");
--> statement-breakpoint
CREATE INDEX "promotion_runs_school_from_created_idx" ON "promotion_runs" USING btree ("school_id","from_academic_year_id","created_at");
--> statement-breakpoint
CREATE INDEX "school_holidays_year_range_idx" ON "school_holidays" USING btree ("school_id","academic_year_id","start_date","end_date");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_attendance_one_active_teacher_per_class" ON "class_attendance_assignments" USING btree ("school_id","academic_year_id","class_id") WHERE "class_attendance_assignments"."is_active";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_attendance_one_active_class_per_teacher" ON "class_attendance_assignments" USING btree ("school_id","academic_year_id","teacher_id") WHERE "class_attendance_assignments"."is_active";
--> statement-breakpoint
CREATE INDEX "class_attendance_assignments_class_idx" ON "class_attendance_assignments" USING btree ("school_id","class_id","is_active");
--> statement-breakpoint
CREATE INDEX "class_attendance_assignments_teacher_idx" ON "class_attendance_assignments" USING btree ("school_id","teacher_id","is_active");
--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_subject_assignments_active_uq" ON "teacher_subject_assignments" USING btree ("school_id","academic_year_id","teacher_id","class_id","subject_id") WHERE "teacher_subject_assignments"."is_active";
--> statement-breakpoint
CREATE INDEX "teacher_subject_assignments_teacher_active_idx" ON "teacher_subject_assignments" USING btree ("school_id","teacher_id","is_active");
--> statement-breakpoint
CREATE INDEX "teacher_subject_assignments_class_active_idx" ON "teacher_subject_assignments" USING btree ("school_id","class_id","is_active");
--> statement-breakpoint
CREATE INDEX "teacher_subject_assignments_year_subject_idx" ON "teacher_subject_assignments" USING btree ("school_id","academic_year_id","subject_id");
