CREATE TYPE "public"."academic_year_status" AS ENUM('PLANNED', 'ACTIVE', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."assessment_component_type" AS ENUM('THEORY', 'PRACTICAL', 'INTERNAL', 'TOTAL', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."attendance_session_status" AS ENUM('DRAFT', 'FINALIZED');--> statement-breakpoint
CREATE TYPE "public"."attendance_status" AS ENUM('PRESENT', 'ABSENT', 'LEAVE', 'HALF_DAY');--> statement-breakpoint
CREATE TYPE "public"."auth_token_purpose" AS ENUM('EMAIL_VERIFICATION', 'PASSWORD_RESET', 'TEACHER_INVITE');--> statement-breakpoint
CREATE TYPE "public"."enrollment_status" AS ENUM('ACTIVE', 'PROMOTED', 'TRANSFERRED', 'WITHDRAWN', 'COMPLETED');--> statement-breakpoint
CREATE TYPE "public"."exam_config_status" AS ENUM('DRAFT', 'ACTIVE', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."examination_status" AS ENUM('DRAFT', 'ACTIVE', 'LOCKED');--> statement-breakpoint
CREATE TYPE "public"."export_type" AS ENUM('STUDENTS_XLSX', 'CLASS_LIST_XLSX', 'MARKS_XLSX', 'ATTENDANCE_XLSX', 'RESULT_SNAPSHOTS_XLSX', 'MARKSHEET_PDF', 'CLASS_RESULTS_PDF', 'TABULATION_PDF', 'MERIT_LIST_PDF', 'OVERALL_MARKSHEET_PDF', 'OVERALL_CLASS_RESULTS_PDF', 'OVERALL_MERIT_LIST_PDF', 'ATTENDANCE_REGISTER_PDF', 'ATTENDANCE_SUMMARY_PDF', 'STUDENT_PROFILE_PDF', 'EXAM_SUMMARY_PDF');--> statement-breakpoint
CREATE TYPE "public"."gender" AS ENUM('MALE', 'FEMALE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."holiday_type" AS ENUM('HOLIDAY', 'VACATION');--> statement-breakpoint
CREATE TYPE "public"."import_type" AS ENUM('STUDENTS', 'MARKS');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('TEMPLATE_ISSUED', 'PENDING', 'VALIDATING', 'NEEDS_CONFIRMATION', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."mark_entry_status" AS ENUM('NOT_ENTERED', 'PRESENT', 'ABSENT', 'EXEMPTED');--> statement-breakpoint
CREATE TYPE "public"."marksheet_status" AS ENUM('DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'PUBLISHED');--> statement-breakpoint
CREATE TYPE "public"."promotion_outcome" AS ENUM('PROMOTED', 'RETAINED', 'PENDING', 'NOT_APPLICABLE');--> statement-breakpoint
CREATE TYPE "public"."promotion_status" AS ENUM('PENDING', 'COMPLETED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."publication_status" AS ENUM('UNPUBLISHED', 'PUBLISHED');--> statement-breakpoint
CREATE TYPE "public"."publication_type" AS ENUM('EXAM_CLASS', 'OVERALL_CLASS');--> statement-breakpoint
CREATE TYPE "public"."record_status" AS ENUM('ACTIVE', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."result_policy_scope" AS ENUM('EXAM', 'OVERALL');--> statement-breakpoint
CREATE TYPE "public"."result_status" AS ENUM('PASS', 'FAIL');--> statement-breakpoint
CREATE TYPE "public"."school_status" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."snapshot_version_status" AS ENUM('STAGING', 'READY', 'ACTIVE', 'SUPERSEDED', 'RETIRED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."student_status" AS ENUM('ACTIVE', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."student_subject_status" AS ENUM('ACTIVE', 'DROPPED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('SCHOOL_ADMIN', 'TEACHER');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('INVITED', 'ACTIVE', 'INACTIVE', 'LOCKED');--> statement-breakpoint
CREATE TABLE "school_settings" (
	"school_id" uuid PRIMARY KEY NOT NULL,
	"weekly_offs" smallint[] DEFAULT '{6,7}'::smallint[] NOT NULL,
	"attendance_policy" jsonb NOT NULL,
	"public_disclosure" jsonb NOT NULL,
	"allow_teacher_marks_import" boolean DEFAULT false NOT NULL,
	"public_results_enabled" boolean DEFAULT false NOT NULL,
	"marks_autosave_enabled" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_settings_weekly_offs_range" CHECK ("school_settings"."weekly_offs" <@ ARRAY[1,2,3,4,5,6,7]::smallint[])
);
--> statement-breakpoint
CREATE TABLE "schools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo_key" text,
	"address_line1" text,
	"address_line2" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"country" text,
	"phone" text,
	"email" text,
	"website" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"status" "school_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schools_name_len" CHECK (char_length("schools"."name") between 2 and 160),
	CONSTRAINT "schools_slug_regex" CHECK ("schools"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
	CONSTRAINT "schools_email_lower" CHECK ("schools"."email" is null or "schools"."email" = lower("schools"."email"))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"role" "user_role" NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"teacher_code" text,
	"status" "user_status" DEFAULT 'ACTIVE' NOT NULL,
	"email_verified_at" timestamp with time zone,
	"phone_verified_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"failed_login_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"invited_by" uuid,
	"deactivated_at" timestamp with time zone,
	"deactivation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "users_email_lower" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_failed_login_nonneg" CHECK ("users"."failed_login_attempts" >= 0),
	CONSTRAINT "users_full_name_len" CHECK (char_length("users"."full_name") between 2 and 120)
);
--> statement-breakpoint
CREATE TABLE "auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" "auth_token_purpose" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_tokens_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"rotated_from_id" uuid,
	"refresh_token_hash" text NOT NULL,
	"csrf_token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"reuse_detected_at" timestamp with time zone,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_sessions_school_id_id_uq" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"school_id" uuid,
	"actor_user_id" uuid,
	"actor_role" "user_role",
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" text,
	"reason" text,
	"before" jsonb,
	"after" jsonb,
	"request_id" text,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "academic_years" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" "academic_year_status" DEFAULT 'PLANNED' NOT NULL,
	"activated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"activated_by" uuid,
	"closed_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_years_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "academic_years_date_order" CHECK ("academic_years"."end_date" > "academic_years"."start_date"),
	CONSTRAINT "academic_years_name_len" CHECK (char_length("academic_years"."name") between 4 and 40)
);
--> statement-breakpoint
CREATE TABLE "grading_scheme_bands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"grading_scheme_id" uuid NOT NULL,
	"grade" text NOT NULL,
	"min_percentage" numeric(5, 2) NOT NULL,
	"max_percentage" numeric(5, 2) NOT NULL,
	"grade_point" numeric(4, 2),
	"is_pass" boolean NOT NULL,
	"sort_order" smallint NOT NULL,
	CONSTRAINT "grading_scheme_bands_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "grading_scheme_bands_range" CHECK ("grading_scheme_bands"."min_percentage" >= 0 and "grading_scheme_bands"."max_percentage" <= 100 and "grading_scheme_bands"."min_percentage" < "grading_scheme_bands"."max_percentage"),
	CONSTRAINT "grading_scheme_bands_grade_len" CHECK (char_length("grading_scheme_bands"."grade") between 1 and 8)
);
--> statement-breakpoint
CREATE TABLE "grading_schemes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" uuid,
	"is_default" boolean DEFAULT false NOT NULL,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grading_schemes_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "grading_schemes_version_positive" CHECK ("grading_schemes"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "result_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"scope" "result_policy_scope" DEFAULT 'EXAM' NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" uuid,
	"policy" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_policies_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_policies_policy_object" CHECK (jsonb_typeof("result_policies"."policy") = 'object'),
	CONSTRAINT "result_policies_version_positive" CHECK ("result_policies"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invited_by_fk" FOREIGN KEY ("school_id","invited_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_fk" FOREIGN KEY ("school_id","user_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_fk" FOREIGN KEY ("school_id","user_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_rotated_from_fk" FOREIGN KEY ("rotated_from_id") REFERENCES "public"."user_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_fk" FOREIGN KEY ("school_id","actor_user_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_activated_by_fk" FOREIGN KEY ("school_id","activated_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_closed_by_fk" FOREIGN KEY ("school_id","closed_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_scheme_bands" ADD CONSTRAINT "grading_scheme_bands_scheme_fk" FOREIGN KEY ("school_id","grading_scheme_id") REFERENCES "public"."grading_schemes"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_schemes" ADD CONSTRAINT "grading_schemes_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_schemes" ADD CONSTRAINT "grading_schemes_supersedes_fk" FOREIGN KEY ("school_id","supersedes_id") REFERENCES "public"."grading_schemes"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_schemes" ADD CONSTRAINT "grading_schemes_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_policies" ADD CONSTRAINT "result_policies_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_policies" ADD CONSTRAINT "result_policies_supersedes_fk" FOREIGN KEY ("school_id","supersedes_id") REFERENCES "public"."result_policies"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_policies" ADD CONSTRAINT "result_policies_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "schools_slug_uq" ON "schools" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "schools_status_idx" ON "schools" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_teacher_code_uq" ON "users" USING btree ("school_id","teacher_code") WHERE "users"."teacher_code" is not null;--> statement-breakpoint
CREATE INDEX "users_school_role_status_idx" ON "users" USING btree ("school_id","role","status");--> statement-breakpoint
CREATE INDEX "users_school_full_name_idx" ON "users" USING btree ("school_id","full_name");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_tokens_token_hash_uq" ON "auth_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "auth_tokens_user_purpose_idx" ON "auth_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "auth_tokens_expiry_idx" ON "auth_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_sessions_refresh_token_uq" ON "user_sessions" USING btree ("refresh_token_hash");--> statement-breakpoint
CREATE INDEX "user_sessions_user_created_idx" ON "user_sessions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "user_sessions_family_idx" ON "user_sessions" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "user_sessions_live_expiry_idx" ON "user_sessions" USING btree ("expires_at") WHERE "user_sessions"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "audit_logs_school_created_idx" ON "audit_logs" USING btree ("school_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_school_resource_idx" ON "audit_logs" USING btree ("school_id","resource_type","resource_id");--> statement-breakpoint
CREATE INDEX "audit_logs_school_actor_idx" ON "audit_logs" USING btree ("school_id","actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_school_action_idx" ON "audit_logs" USING btree ("school_id","action","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_years_name_uq" ON "academic_years" USING btree ("school_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_years_one_active_uq" ON "academic_years" USING btree ("school_id") WHERE "academic_years"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "academic_years_start_idx" ON "academic_years" USING btree ("school_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "grading_scheme_bands_scheme_grade_uq" ON "grading_scheme_bands" USING btree ("school_id","grading_scheme_id","grade");--> statement-breakpoint
CREATE UNIQUE INDEX "grading_schemes_name_version_uq" ON "grading_schemes" USING btree ("school_id","name","version");--> statement-breakpoint
CREATE UNIQUE INDEX "grading_schemes_one_default_uq" ON "grading_schemes" USING btree ("school_id") WHERE "grading_schemes"."is_default" and "grading_schemes"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "result_policies_scope_name_version_uq" ON "result_policies" USING btree ("school_id","scope","name","version");--> statement-breakpoint
CREATE UNIQUE INDEX "result_policies_one_default_per_scope_uq" ON "result_policies" USING btree ("school_id","scope") WHERE "result_policies"."is_default" and "result_policies"."status" = 'ACTIVE';