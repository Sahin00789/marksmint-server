CREATE TABLE "result_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"publication_type" "publication_type" NOT NULL,
	"examination_id" uuid,
	"class_id" uuid NOT NULL,
	"status" "publication_status" DEFAULT 'UNPUBLISHED' NOT NULL,
	"current_version" integer DEFAULT 0 NOT NULL,
	"current_snapshot_version_id" uuid,
	"calculation_policy_id" uuid,
	"access_pin_hash" text,
	"stale_source" boolean DEFAULT false NOT NULL,
	"stale_detected_at" timestamp with time zone,
	"stale_reason" text,
	"first_published_at" timestamp with time zone,
	"last_published_at" timestamp with time zone,
	"last_unpublished_at" timestamp with time zone,
	"last_published_by" uuid,
	"last_unpublished_by" uuid,
	"last_unpublish_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_publications_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_publications_scope_shape" CHECK (("result_publications"."publication_type" = 'EXAM_CLASS' and "result_publications"."examination_id" is not null) or ("result_publications"."publication_type" = 'OVERALL_CLASS' and "result_publications"."examination_id" is null)),
	CONSTRAINT "result_publications_current_version_nonneg" CHECK ("result_publications"."current_version" >= 0),
	CONSTRAINT "result_publications_published_pointer" CHECK ("result_publications"."status" = 'UNPUBLISHED' or "result_publications"."current_snapshot_version_id" is not null),
	CONSTRAINT "result_publications_stale_reason_len" CHECK ("result_publications"."stale_reason" is null or char_length("result_publications"."stale_reason") <= 500),
	CONSTRAINT "result_publications_unpublish_reason_len" CHECK ("result_publications"."last_unpublish_reason" is null or char_length("result_publications"."last_unpublish_reason") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "result_snapshot_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot_data_version" integer DEFAULT 1 NOT NULL,
	"status" "snapshot_version_status" DEFAULT 'STAGING' NOT NULL,
	"calculation_config" jsonb NOT NULL,
	"grading_snapshot" jsonb NOT NULL,
	"disclosure_snapshot" jsonb NOT NULL,
	"source_snapshot_references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_students" integer DEFAULT 0 NOT NULL,
	"source_revision" text NOT NULL,
	"checksum" text,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"generated_by" uuid NOT NULL,
	"activated_at" timestamp with time zone,
	"activated_by" uuid,
	"superseded_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"retired_by" uuid,
	"snapshot_rows_purged_at" timestamp with time zone,
	"failure_code" text,
	"failure_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_snapshot_versions_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_snapshot_versions_version_positive" CHECK ("result_snapshot_versions"."version" >= 1),
	CONSTRAINT "result_snapshot_versions_data_version_positive" CHECK ("result_snapshot_versions"."snapshot_data_version" >= 1),
	CONSTRAINT "result_snapshot_versions_total_students_nonneg" CHECK ("result_snapshot_versions"."total_students" >= 0),
	CONSTRAINT "result_snapshot_versions_checksum_shape" CHECK ("result_snapshot_versions"."checksum" is null or "result_snapshot_versions"."checksum" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "result_snapshot_versions_source_revision_shape" CHECK ("result_snapshot_versions"."source_revision" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "result_snapshot_versions_failure_message_len" CHECK ("result_snapshot_versions"."failure_message" is null or char_length("result_snapshot_versions"."failure_message") <= 500)
);
--> statement-breakpoint
CREATE TABLE "published_result_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"snapshot_version_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"student_name" text NOT NULL,
	"roll_number" text NOT NULL,
	"subject_results" jsonb NOT NULL,
	"exam_results" jsonb,
	"total_obtained" numeric(9, 2) NOT NULL,
	"total_full" numeric(9, 2) NOT NULL,
	"percentage" numeric(5, 2) NOT NULL,
	"percentage_unrounded" numeric(9, 6) NOT NULL,
	"grade" text,
	"grade_point" numeric(4, 2),
	"result_status" "result_status" NOT NULL,
	"rank" integer,
	"rank_tied" boolean DEFAULT false NOT NULL,
	"included_subjects" integer DEFAULT 0 NOT NULL,
	"absent_subjects" integer DEFAULT 0 NOT NULL,
	"exempted_subjects" integer DEFAULT 0 NOT NULL,
	"promotion_status" "promotion_outcome",
	"remarks" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "published_result_snapshots_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "published_result_snapshots_student_name_len" CHECK (char_length("published_result_snapshots"."student_name") between 1 and 120),
	CONSTRAINT "published_result_snapshots_roll_len" CHECK (char_length("published_result_snapshots"."roll_number") between 1 and 20),
	CONSTRAINT "published_result_snapshots_totals" CHECK ("published_result_snapshots"."total_obtained" >= 0 and "published_result_snapshots"."total_full" > 0 and "published_result_snapshots"."total_obtained" <= "published_result_snapshots"."total_full"),
	CONSTRAINT "published_result_snapshots_percentage_range" CHECK ("published_result_snapshots"."percentage" >= 0 and "published_result_snapshots"."percentage" <= 100),
	CONSTRAINT "published_result_snapshots_rank_positive" CHECK ("published_result_snapshots"."rank" is null or "published_result_snapshots"."rank" > 0),
	CONSTRAINT "published_result_snapshots_counts_nonneg" CHECK ("published_result_snapshots"."included_subjects" >= 0 and "published_result_snapshots"."absent_subjects" >= 0 and "published_result_snapshots"."exempted_subjects" >= 0),
	CONSTRAINT "published_result_snapshots_remarks_len" CHECK ("published_result_snapshots"."remarks" is null or char_length("published_result_snapshots"."remarks") <= 500)
);
--> statement-breakpoint
CREATE TABLE "result_snapshot_class_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"snapshot_version_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"total_students" integer DEFAULT 0 NOT NULL,
	"appeared_students" integer DEFAULT 0 NOT NULL,
	"passed_students" integer DEFAULT 0 NOT NULL,
	"failed_students" integer DEFAULT 0 NOT NULL,
	"absent_students" integer DEFAULT 0 NOT NULL,
	"promoted_students" integer DEFAULT 0 NOT NULL,
	"retained_students" integer DEFAULT 0 NOT NULL,
	"pass_percentage" numeric(5, 2),
	"average_percentage" numeric(5, 2),
	"highest_percentage" numeric(5, 2),
	"lowest_percentage" numeric(5, 2),
	"grade_distribution" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_snapshot_class_summaries_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_snapshot_class_summaries_counts_nonneg" CHECK ("result_snapshot_class_summaries"."total_students" >= 0 and "result_snapshot_class_summaries"."appeared_students" >= 0 and "result_snapshot_class_summaries"."passed_students" >= 0 and "result_snapshot_class_summaries"."failed_students" >= 0 and "result_snapshot_class_summaries"."absent_students" >= 0 and "result_snapshot_class_summaries"."promoted_students" >= 0 and "result_snapshot_class_summaries"."retained_students" >= 0)
);
--> statement-breakpoint
CREATE TABLE "result_snapshot_subject_statistics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"snapshot_version_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"publication_type" "publication_type" NOT NULL,
	"examination_id" uuid,
	"subject_id" uuid NOT NULL,
	"subject_name" text NOT NULL,
	"full_marks" numeric(9, 2) NOT NULL,
	"appeared_count" integer DEFAULT 0 NOT NULL,
	"passed_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"absent_count" integer DEFAULT 0 NOT NULL,
	"exempted_count" integer DEFAULT 0 NOT NULL,
	"average_obtained" numeric(9, 2),
	"highest_obtained" numeric(9, 2),
	"lowest_obtained" numeric(9, 2),
	"average_percentage" numeric(5, 2),
	"pass_percentage" numeric(5, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_snapshot_subject_statistics_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_snapshot_subject_statistics_full_marks_positive" CHECK ("result_snapshot_subject_statistics"."full_marks" > 0),
	CONSTRAINT "result_snapshot_subject_statistics_counts_nonneg" CHECK ("result_snapshot_subject_statistics"."appeared_count" >= 0 and "result_snapshot_subject_statistics"."passed_count" >= 0 and "result_snapshot_subject_statistics"."failed_count" >= 0 and "result_snapshot_subject_statistics"."absent_count" >= 0 and "result_snapshot_subject_statistics"."exempted_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "result_download_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"snapshot_version_id" uuid NOT NULL,
	"published_result_snapshot_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_download_tokens_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "result_download_tokens_hash_shape" CHECK ("result_download_tokens"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_academic_year_fk" FOREIGN KEY ("school_id","academic_year_id") REFERENCES "public"."academic_years"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_examination_fk" FOREIGN KEY ("school_id","examination_id") REFERENCES "public"."examinations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_policy_fk" FOREIGN KEY ("school_id","calculation_policy_id") REFERENCES "public"."result_policies"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_last_published_by_fk" FOREIGN KEY ("school_id","last_published_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_last_unpublished_by_fk" FOREIGN KEY ("school_id","last_unpublished_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_versions" ADD CONSTRAINT "result_snapshot_versions_publication_fk" FOREIGN KEY ("school_id","publication_id") REFERENCES "public"."result_publications"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_versions" ADD CONSTRAINT "result_snapshot_versions_generated_by_fk" FOREIGN KEY ("school_id","generated_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_versions" ADD CONSTRAINT "result_snapshot_versions_activated_by_fk" FOREIGN KEY ("school_id","activated_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_versions" ADD CONSTRAINT "result_snapshot_versions_retired_by_fk" FOREIGN KEY ("school_id","retired_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "published_result_snapshots" ADD CONSTRAINT "published_result_snapshots_publication_fk" FOREIGN KEY ("school_id","publication_id") REFERENCES "public"."result_publications"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "published_result_snapshots" ADD CONSTRAINT "published_result_snapshots_version_fk" FOREIGN KEY ("school_id","snapshot_version_id") REFERENCES "public"."result_snapshot_versions"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "published_result_snapshots" ADD CONSTRAINT "published_result_snapshots_enrollment_fk" FOREIGN KEY ("school_id","enrollment_id") REFERENCES "public"."student_enrollments"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "published_result_snapshots" ADD CONSTRAINT "published_result_snapshots_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "published_result_snapshots" ADD CONSTRAINT "published_result_snapshots_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_download_tokens" ADD CONSTRAINT "result_download_tokens_publication_fk" FOREIGN KEY ("school_id","publication_id") REFERENCES "public"."result_publications"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_download_tokens" ADD CONSTRAINT "result_download_tokens_version_fk" FOREIGN KEY ("school_id","snapshot_version_id") REFERENCES "public"."result_snapshot_versions"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_download_tokens" ADD CONSTRAINT "result_download_tokens_snapshot_fk" FOREIGN KEY ("school_id","published_result_snapshot_id") REFERENCES "public"."published_result_snapshots"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_class_summaries" ADD CONSTRAINT "result_snapshot_class_summaries_version_fk" FOREIGN KEY ("school_id","snapshot_version_id") REFERENCES "public"."result_snapshot_versions"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_class_summaries" ADD CONSTRAINT "result_snapshot_class_summaries_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_subject_statistics" ADD CONSTRAINT "result_snapshot_subject_statistics_version_fk" FOREIGN KEY ("school_id","snapshot_version_id") REFERENCES "public"."result_snapshot_versions"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_subject_statistics" ADD CONSTRAINT "result_snapshot_subject_statistics_class_fk" FOREIGN KEY ("school_id","class_id") REFERENCES "public"."classes"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_subject_statistics" ADD CONSTRAINT "result_snapshot_subject_statistics_exam_fk" FOREIGN KEY ("school_id","examination_id") REFERENCES "public"."examinations"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_snapshot_subject_statistics" ADD CONSTRAINT "result_snapshot_subject_statistics_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_current_snapshot_version_fk" FOREIGN KEY ("school_id","current_snapshot_version_id") REFERENCES "public"."result_snapshot_versions"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_publication_exam_class" ON "result_publications" USING btree ("school_id","academic_year_id","examination_id","class_id") WHERE "result_publications"."publication_type" = 'EXAM_CLASS';
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_publication_overall_class" ON "result_publications" USING btree ("school_id","academic_year_id","class_id") WHERE "result_publications"."publication_type" = 'OVERALL_CLASS';
--> statement-breakpoint
CREATE INDEX "result_publications_scope_idx" ON "result_publications" USING btree ("school_id","academic_year_id","publication_type","class_id");
--> statement-breakpoint
CREATE INDEX "result_publications_school_status_idx" ON "result_publications" USING btree ("school_id","status");
--> statement-breakpoint
CREATE INDEX "result_publications_stale_idx" ON "result_publications" USING btree ("school_id","publication_type") WHERE "result_publications"."stale_source";
--> statement-breakpoint
CREATE UNIQUE INDEX "result_snapshot_versions_publication_version_uq" ON "result_snapshot_versions" USING btree ("publication_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_snapshot_one_active" ON "result_snapshot_versions" USING btree ("publication_id") WHERE "result_snapshot_versions"."status" = 'ACTIVE';
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_snapshot_one_in_flight" ON "result_snapshot_versions" USING btree ("publication_id") WHERE "result_snapshot_versions"."status" in ('STAGING', 'READY');
--> statement-breakpoint
CREATE INDEX "result_snapshot_versions_publication_idx" ON "result_snapshot_versions" USING btree ("publication_id","version");
--> statement-breakpoint
CREATE UNIQUE INDEX "published_result_snapshots_version_enrollment_uq" ON "published_result_snapshots" USING btree ("school_id","snapshot_version_id","enrollment_id");
--> statement-breakpoint
CREATE INDEX "published_result_snapshots_version_rank_idx" ON "published_result_snapshots" USING btree ("snapshot_version_id","class_id","rank");
--> statement-breakpoint
CREATE INDEX "published_result_snapshots_publication_student_idx" ON "published_result_snapshots" USING btree ("publication_id","student_id");
--> statement-breakpoint
CREATE INDEX "published_result_snapshots_version_roll_idx" ON "published_result_snapshots" USING btree ("snapshot_version_id","roll_number");
--> statement-breakpoint
CREATE UNIQUE INDEX "result_snapshot_class_summaries_version_class_uq" ON "result_snapshot_class_summaries" USING btree ("school_id","snapshot_version_id","class_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "result_snapshot_subject_statistics_version_subject_uq" ON "result_snapshot_subject_statistics" USING btree ("school_id","snapshot_version_id","subject_id");
--> statement-breakpoint
CREATE INDEX "result_snapshot_subject_statistics_version_idx" ON "result_snapshot_subject_statistics" USING btree ("snapshot_version_id","subject_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "result_download_tokens_hash_uq" ON "result_download_tokens" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "result_download_tokens_publication_active_idx" ON "result_download_tokens" USING btree ("publication_id","expires_at");
--> statement-breakpoint
CREATE TRIGGER result_publications_set_updated_at
  BEFORE UPDATE ON result_publications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER result_snapshot_versions_set_updated_at
  BEFORE UPDATE ON result_snapshot_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_result_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'SNAPSHOT_IMMUTABLE' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER published_result_snapshots_immutable
  BEFORE UPDATE OR DELETE ON published_result_snapshots
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
--> statement-breakpoint
CREATE TRIGGER result_snapshot_class_summaries_immutable
  BEFORE UPDATE OR DELETE ON result_snapshot_class_summaries
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
--> statement-breakpoint
CREATE TRIGGER result_snapshot_subject_statistics_immutable
  BEFORE UPDATE OR DELETE ON result_snapshot_subject_statistics
  FOR EACH ROW EXECUTE FUNCTION prevent_result_snapshot_mutation();
