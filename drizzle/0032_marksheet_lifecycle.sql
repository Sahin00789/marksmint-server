-- Marksheet lifecycle, revisions, correction requests, and audit log.
-- Enhances marksheets to support per-evaluation submission units and immutable revisions.

DO $$ BEGIN
  CREATE TYPE "public"."marksheet_revision_type" AS ENUM('INITIAL', 'CORRECTION');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."marksheet_revision_status" AS ENUM('DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'VERIFIED', 'CORRECTION_SUBMITTED', 'REJECTED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."mark_correction_request_status" AS ENUM('CORRECTION_REQUESTED', 'APPROVED', 'REJECTED', 'EXPIRED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

ALTER TABLE "public"."marks_sheets"
  ADD COLUMN IF NOT EXISTS "assessment_component_id" uuid,
  ADD COLUMN IF NOT EXISTS "active_verified_revision_id" uuid,
  ADD COLUMN IF NOT EXISTS "created_by" uuid;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_sheets"
    ADD CONSTRAINT "marks_sheets_assessment_component_fk"
    FOREIGN KEY ("school_id","assessment_component_id") REFERENCES "public"."assessment_components"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_sheets"
    ADD CONSTRAINT "marks_sheets_created_by_fk"
    FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "marks_sheets_component_idx" ON "public"."marks_sheets" USING btree ("school_id","assessment_component_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marks_sheets_config_component_uq"
  ON "public"."marks_sheets" USING btree ("school_id","exam_subject_configuration_id","assessment_component_id")
  WHERE "assessment_component_id" IS NOT NULL;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."marksheet_revisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "marksheet_id" uuid NOT NULL,
  "revision_number" integer NOT NULL,
  "revision_type" "marksheet_revision_type" DEFAULT 'INITIAL' NOT NULL,
  "status" "marksheet_revision_status" DEFAULT 'DRAFT' NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "submitted_by" uuid,
  "submitted_at" timestamp with time zone,
  "verified_by" uuid,
  "verified_at" timestamp with time zone,
  "verification_comment" text,
  "correction_request_id" uuid,
  "based_on_revision_id" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "marksheet_revisions_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "marksheet_revisions_number_positive" CHECK ("revision_number" >= 1),
  CONSTRAINT "marksheet_revisions_verification_comment_len" CHECK ("verification_comment" is null or char_length("verification_comment") between 3 and 1000)
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "marksheet_revisions_sheet_number_uq" ON "public"."marksheet_revisions" USING btree ("school_id","marksheet_id","revision_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marksheet_revisions_sheet_status_idx" ON "public"."marksheet_revisions" USING btree ("school_id","marksheet_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marksheet_revisions_sheet_created_idx" ON "public"."marksheet_revisions" USING btree ("school_id","marksheet_id","created_at");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_marksheet_fk"
    FOREIGN KEY ("school_id","marksheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_created_by_fk"
    FOREIGN KEY ("school_id","created_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_submitted_by_fk"
    FOREIGN KEY ("school_id","submitted_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_verified_by_fk"
    FOREIGN KEY ("school_id","verified_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_based_on_fk"
    FOREIGN KEY ("school_id","based_on_revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_sheets"
    ADD CONSTRAINT "marks_sheets_active_verified_revision_fk"
    FOREIGN KEY ("school_id","active_verified_revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."evaluation_mark_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "revision_id" uuid NOT NULL,
  "student_id" uuid NOT NULL,
  "marks" numeric(7,2),
  "entry_status" "mark_entry_status" DEFAULT 'MISSING' NOT NULL,
  "remarks" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "evaluation_mark_entries_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "evaluation_mark_entries_marks_nonneg" CHECK ("marks" is null or "marks" >= 0),
  CONSTRAINT "evaluation_mark_entries_status_marks_consistency" CHECK (("entry_status" = 'PRESENT' and "marks" is not null) or ("entry_status" in ('ABSENT','EXEMPTED','MISSING') and "marks" is null)),
  CONSTRAINT "evaluation_mark_entries_remarks_len" CHECK ("remarks" is null or char_length("remarks") <= 500)
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "evaluation_mark_entries_revision_student_uq" ON "public"."evaluation_mark_entries" USING btree ("school_id","revision_id","student_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluation_mark_entries_revision_status_idx" ON "public"."evaluation_mark_entries" USING btree ("school_id","revision_id","entry_status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluation_mark_entries_revision_student_idx" ON "public"."evaluation_mark_entries" USING btree ("school_id","revision_id","student_id");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."evaluation_mark_entries"
    ADD CONSTRAINT "evaluation_mark_entries_revision_fk"
    FOREIGN KEY ("school_id","revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."evaluation_mark_entries"
    ADD CONSTRAINT "evaluation_mark_entries_student_fk"
    FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."mark_correction_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "marksheet_id" uuid NOT NULL,
  "current_verified_revision_id" uuid NOT NULL,
  "requested_by" uuid NOT NULL,
  "reason" text NOT NULL,
  "supporting_explanation" text,
  "status" "mark_correction_request_status" DEFAULT 'CORRECTION_REQUESTED' NOT NULL,
  "approved_by" uuid,
  "approved_at" timestamp with time zone,
  "rejected_by" uuid,
  "rejected_at" timestamp with time zone,
  "rejection_reason" text,
  "assigned_editor_id" uuid,
  "deadline" timestamp with time zone,
  "correction_revision_id" uuid,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "mark_correction_requests_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "mark_correction_requests_reason_len" CHECK (char_length("reason") between 3 and 1000),
  CONSTRAINT "mark_correction_requests_supporting_explanation_len" CHECK ("supporting_explanation" is null or char_length("supporting_explanation") <= 2000),
  CONSTRAINT "mark_correction_requests_rejection_reason_len" CHECK ("rejection_reason" is null or char_length("rejection_reason") between 3 and 1000)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "mark_correction_requests_marksheet_idx" ON "public"."mark_correction_requests" USING btree ("school_id","marksheet_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mark_correction_requests_status_idx" ON "public"."mark_correction_requests" USING btree ("school_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mark_correction_requests_deadline_idx" ON "public"."mark_correction_requests" USING btree ("deadline");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_marksheet_fk"
    FOREIGN KEY ("school_id","marksheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_verified_revision_fk"
    FOREIGN KEY ("school_id","current_verified_revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_requested_by_fk"
    FOREIGN KEY ("school_id","requested_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_approved_by_fk"
    FOREIGN KEY ("school_id","approved_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_rejected_by_fk"
    FOREIGN KEY ("school_id","rejected_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_assigned_editor_fk"
    FOREIGN KEY ("school_id","assigned_editor_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."mark_correction_requests"
    ADD CONSTRAINT "mark_correction_requests_correction_revision_fk"
    FOREIGN KEY ("school_id","correction_revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_revisions"
    ADD CONSTRAINT "marksheet_revisions_correction_request_fk"
    FOREIGN KEY ("school_id","correction_request_id") REFERENCES "public"."mark_correction_requests"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."marksheet_audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "marksheet_id" uuid NOT NULL,
  "revision_id" uuid,
  "correction_request_id" uuid,
  "actor_user_id" uuid NOT NULL,
  "action" text NOT NULL,
  "entity_type" text DEFAULT 'marksheet' NOT NULL,
  "entity_id" uuid,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "marksheet_audit_logs_school_id_id_uq" UNIQUE("school_id","id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "marksheet_audit_logs_marksheet_created_idx" ON "public"."marksheet_audit_logs" USING btree ("school_id","marksheet_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marksheet_audit_logs_revision_idx" ON "public"."marksheet_audit_logs" USING btree ("school_id","revision_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marksheet_audit_logs_actor_idx" ON "public"."marksheet_audit_logs" USING btree ("school_id","actor_user_id");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_audit_logs"
    ADD CONSTRAINT "marksheet_audit_logs_marksheet_fk"
    FOREIGN KEY ("school_id","marksheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_audit_logs"
    ADD CONSTRAINT "marksheet_audit_logs_revision_fk"
    FOREIGN KEY ("school_id","revision_id") REFERENCES "public"."marksheet_revisions"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_audit_logs"
    ADD CONSTRAINT "marksheet_audit_logs_correction_request_fk"
    FOREIGN KEY ("school_id","correction_request_id") REFERENCES "public"."mark_correction_requests"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "public"."marksheet_audit_logs"
    ADD CONSTRAINT "marksheet_audit_logs_actor_fk"
    FOREIGN KEY ("school_id","actor_user_id") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

-- Enforce immutability of evaluation_mark_entries for non-draft revisions.
CREATE OR REPLACE FUNCTION enforce_evaluation_mark_entry_editable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_school_id uuid;
  v_revision_id uuid;
  v_status text;
BEGIN
  IF coalesce(current_setting('app.correction_mode', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  v_school_id := coalesce(NEW.school_id, OLD.school_id);
  v_revision_id := coalesce(NEW.revision_id, OLD.revision_id);
  SELECT status::text INTO v_status
    FROM marksheet_revisions
    WHERE school_id = v_school_id AND id = v_revision_id;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'REVISION_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_status NOT IN ('DRAFT') THEN
    RAISE EXCEPTION 'REVISION_NOT_EDITABLE' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS enforce_evaluation_mark_entry_editable_trigger ON "public"."evaluation_mark_entries";--> statement-breakpoint
CREATE TRIGGER enforce_evaluation_mark_entry_editable_trigger
BEFORE INSERT OR UPDATE OR DELETE ON "public"."evaluation_mark_entries"
FOR EACH ROW EXECUTE FUNCTION enforce_evaluation_mark_entry_editable();--> statement-breakpoint

-- Prevent updates to immutable revision metadata once submitted/verified/rejected/superseded/correction submitted.
CREATE OR REPLACE FUNCTION enforce_marksheet_revision_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status IN ('SUBMITTED', 'CHANGES_REQUESTED', 'VERIFIED', 'CORRECTION_SUBMITTED', 'REJECTED', 'SUPERSEDED') THEN
    -- allow status transition to SUPERSEDED/VERIFIED/CHANGES_REQUESTED only through controlled updates
    IF NEW.status = OLD.status AND NEW.verification_comment IS NOT DISTINCT FROM OLD.verification_comment
       AND NEW.verified_by IS NOT DISTINCT FROM OLD.verified_by AND NEW.verified_at IS NOT DISTINCT FROM OLD.verified_at
       AND NEW.submitted_by IS NOT DISTINCT FROM OLD.submitted_by AND NEW.submitted_at IS NOT DISTINCT FROM OLD.submitted_at
       AND NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
      RETURN NEW;
    END IF;
    -- allow controlled status transitions
    IF OLD.status = 'SUBMITTED' AND NEW.status IN ('VERIFIED', 'CHANGES_REQUESTED', 'SUPERSEDED') THEN RETURN NEW; END IF;
    IF OLD.status = 'CORRECTION_SUBMITTED' AND NEW.status IN ('VERIFIED', 'REJECTED', 'SUPERSEDED') THEN RETURN NEW; END IF;
    IF OLD.status = 'CHANGES_REQUESTED' AND NEW.status IN ('SUPERSEDED') THEN RETURN NEW; END IF;
    IF OLD.status = 'VERIFIED' AND NEW.status IN ('SUPERSEDED') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'REVISION_IMMUTABLE' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS enforce_marksheet_revision_immutable_trigger ON "public"."marksheet_revisions";--> statement-breakpoint
CREATE TRIGGER enforce_marksheet_revision_immutable_trigger
BEFORE UPDATE ON "public"."marksheet_revisions"
FOR EACH ROW EXECUTE FUNCTION enforce_marksheet_revision_immutable();-- Drop legacy config-level uniqueness; per-evaluation marksheets now own the lifecycle.
ALTER TABLE "public"."marks_sheets" DROP CONSTRAINT IF EXISTS "marks_sheets_exam_subject_configuration_uq";--> statement-breakpoint

-- Backfill: attach single-component existing marksheets to their component.
UPDATE "public"."marks_sheets" ms
SET assessment_component_id = ac.id
FROM (
  SELECT school_id, exam_subject_configuration_id, min(id::text)::uuid AS id, count(*) AS cnt
  FROM "public"."assessment_components"
  GROUP BY school_id, exam_subject_configuration_id
) ac
WHERE ms.school_id = ac.school_id
  AND ms.exam_subject_configuration_id = ac.exam_subject_configuration_id
  AND ac.cnt = 1
  AND ms.assessment_component_id IS NULL;--> statement-breakpoint

-- For multi-component legacy sheets, attach the original sheet to the first component by display order.
UPDATE "public"."marks_sheets" ms
SET assessment_component_id = ac.id
FROM (
  SELECT DISTINCT ON (school_id, exam_subject_configuration_id)
    school_id, exam_subject_configuration_id, id
  FROM "public"."assessment_components"
  ORDER BY school_id, exam_subject_configuration_id, display_order ASC, id ASC
) ac
WHERE ms.school_id = ac.school_id
  AND ms.exam_subject_configuration_id = ac.exam_subject_configuration_id
  AND ms.assessment_component_id IS NULL;--> statement-breakpoint

-- Backfill: for multi-component configs, create per-evaluation marksheets for remaining components.
INSERT INTO "public"."marks_sheets" (
  school_id, exam_subject_configuration_id, assessment_component_id, status, version,
  submitted_at, submitted_by, verified_at, verified_by, rejected_at, rejected_by, rejection_reason,
  reopened_at, reopened_by, reopen_reason, last_modified_by, last_modified_at, created_by, created_at, updated_at
)
SELECT
  ms.school_id, ms.exam_subject_configuration_id, ac.id, ms.status, ms.version,
  ms.submitted_at, ms.submitted_by, ms.verified_at, ms.verified_by, ms.rejected_at, ms.rejected_by, ms.rejection_reason,
  ms.reopened_at, ms.reopened_by, ms.reopen_reason, ms.last_modified_by, ms.last_modified_at, ms.created_by, ms.created_at, ms.updated_at
FROM "public"."marks_sheets" ms
JOIN "public"."assessment_components" ac
  ON ac.school_id = ms.school_id AND ac.exam_subject_configuration_id = ms.exam_subject_configuration_id
WHERE ms.assessment_component_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."marks_sheets" ms2
    WHERE ms2.school_id = ms.school_id
      AND ms2.exam_subject_configuration_id = ms.exam_subject_configuration_id
      AND ms2.assessment_component_id = ac.id
  );--> statement-breakpoint

-- Create initial revisions for backfilled marksheets that have no revisions.
INSERT INTO "public"."marksheet_revisions" (
  school_id, marksheet_id, revision_number, revision_type, status, created_by, created_at, submitted_by, submitted_at, verified_by, verified_at, updated_at
)
SELECT
  ms.school_id, ms.id, 1,
  'INITIAL'::"public"."marksheet_revision_type",
  CASE
    WHEN ms.status IN ('VERIFIED','PUBLISHED') THEN 'VERIFIED'::"public"."marksheet_revision_status"
    WHEN ms.status = 'SUBMITTED' THEN 'SUBMITTED'::"public"."marksheet_revision_status"
    ELSE 'DRAFT'::"public"."marksheet_revision_status"
  END,
  COALESCE(ms.last_modified_by, ms.submitted_by, ms.created_by, (SELECT u.id FROM "public"."users" u WHERE u.school_id = ms.school_id ORDER BY u.created_at ASC LIMIT 1)),
  COALESCE(ms.created_at, now()),
  ms.submitted_by, ms.submitted_at,
  ms.verified_by, ms.verified_at,
  now()
FROM "public"."marks_sheets" ms
WHERE ms.assessment_component_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."marksheet_revisions" mr WHERE mr.school_id = ms.school_id AND mr.marksheet_id = ms.id
  );--> statement-breakpoint

-- Set active verified revision for verified/published marksheets.
UPDATE "public"."marks_sheets" ms
SET active_verified_revision_id = mr.id
FROM "public"."marksheet_revisions" mr
WHERE mr.school_id = ms.school_id
  AND mr.marksheet_id = ms.id
  AND mr.status = 'VERIFIED'
  AND ms.status IN ('VERIFIED','PUBLISHED')
  AND ms.active_verified_revision_id IS NULL;--> statement-breakpoint

-- Backfill evaluation mark entries from legacy student_marks + student_mark_components.
-- Imported revisions may already be verified/submitted; allow the one-time backfill
-- through the editability trigger, then restore normal immutability enforcement.
SET LOCAL app.correction_mode = 'on';--> statement-breakpoint

INSERT INTO "public"."evaluation_mark_entries" (
  school_id, revision_id, student_id, marks, entry_status, remarks, created_at, updated_at
)
SELECT
  sm.school_id,
  mr.id,
  sm.student_id,
  CASE
    WHEN sm.status = 'PRESENT' THEN smc.obtained_marks
    ELSE NULL
  END,
  CASE
    WHEN sm.status IN ('ABSENT','EXEMPTED') THEN sm.status::text::"public"."mark_entry_status"
    WHEN sm.status = 'PRESENT' AND smc.obtained_marks IS NOT NULL THEN 'PRESENT'::"public"."mark_entry_status"
    WHEN sm.status = 'PRESENT' AND smc.obtained_marks IS NULL THEN 'MISSING'::"public"."mark_entry_status"
    ELSE 'MISSING'::"public"."mark_entry_status"
  END,
  sm.note,
  COALESCE(sm.updated_at, now()),
  COALESCE(sm.updated_at, now())
FROM "public"."marks_sheets" ms
JOIN "public"."marksheet_revisions" mr ON mr.school_id = ms.school_id AND mr.marksheet_id = ms.id AND mr.revision_number = 1
JOIN "public"."student_marks" sm ON sm.school_id = ms.school_id AND sm.marks_sheet_id = (
  SELECT ms0.id FROM "public"."marks_sheets" ms0
  WHERE ms0.school_id = ms.school_id AND ms0.exam_subject_configuration_id = ms.exam_subject_configuration_id
    AND EXISTS (SELECT 1 FROM "public"."student_marks" sm2 WHERE sm2.school_id = ms0.school_id AND sm2.marks_sheet_id = ms0.id)
  ORDER BY ms0.created_at ASC LIMIT 1
)
LEFT JOIN "public"."student_mark_components" smc
  ON smc.school_id = sm.school_id AND smc.student_mark_id = sm.id AND smc.assessment_component_id = ms.assessment_component_id
WHERE ms.assessment_component_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."evaluation_mark_entries" eme WHERE eme.school_id = ms.school_id AND eme.revision_id = mr.id AND eme.student_id = sm.student_id
  );--> statement-breakpoint

RESET app.correction_mode;
