-- Canonical per-evaluation lifecycle. marks_sheets.status remains a derived
-- compatibility cache, but approval, rejection and re-draft decisions are made
-- from the rows in this table.

CREATE TABLE IF NOT EXISTS "public"."marksheet_evaluation_statuses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL,
  "marks_sheet_id" uuid NOT NULL,
  "assessment_component_id" uuid NOT NULL,
  "status" "public"."marksheet_status" NOT NULL DEFAULT 'DRAFT',
  "version" integer NOT NULL DEFAULT 1,
  "owner_user_id" uuid,
  "submitted_at" timestamptz,
  "verified_at" timestamptz,
  "verified_by" uuid,
  "approved_at" timestamptz,
  "approved_by" uuid,
  "completed_at" timestamptz,
  "completed_by" uuid,
  "rejected_at" timestamptz,
  "rejected_by" uuid,
  "rejection_reason" text,
  "reopened_at" timestamptz,
  "reopened_by" uuid,
  "reopen_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "marksheet_evaluation_statuses_allowed_status"
    CHECK ("status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'COMPLETED', 'REJECTED')),
  CONSTRAINT "marksheet_evaluation_statuses_sheet_component_uq"
    UNIQUE ("school_id", "marks_sheet_id", "assessment_component_id")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "marksheet_evaluation_statuses_sheet_status_idx"
  ON "public"."marksheet_evaluation_statuses" USING btree ("school_id", "marks_sheet_id", "status");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_sheet_fk"
    FOREIGN KEY ("school_id", "marks_sheet_id")
    REFERENCES "public"."marks_sheets"("school_id", "id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_component_fk"
    FOREIGN KEY ("school_id", "assessment_component_id")
    REFERENCES "public"."assessment_components"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_owner_fk"
    FOREIGN KEY ("school_id", "owner_user_id")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_verified_by_fk"
    FOREIGN KEY ("school_id", "verified_by")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_approved_by_fk"
    FOREIGN KEY ("school_id", "approved_by")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_completed_by_fk"
    FOREIGN KEY ("school_id", "completed_by")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_rejected_by_fk"
    FOREIGN KEY ("school_id", "rejected_by")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marksheet_evaluation_statuses"
    ADD CONSTRAINT "marksheet_evaluation_statuses_reopened_by_fk"
    FOREIGN KEY ("school_id", "reopened_by")
    REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

-- Backfill one row per evaluation of every marksheet. Verified/published
-- sheets promote all their evaluations; pending submissions inherit the owner
-- and timestamp recorded in submitted_evaluations; legacy submitted sheets
-- without that list fall back to the sheet submitter.
INSERT INTO "public"."marksheet_evaluation_statuses" (
  "school_id", "marks_sheet_id", "assessment_component_id", "status", "version",
  "owner_user_id", "submitted_at", "verified_at", "verified_by",
  "approved_at", "approved_by", "completed_at", "completed_by",
  "rejected_at", "rejected_by", "rejection_reason"
)
SELECT
  ms.school_id,
  ms.id,
  ac.id,
  CASE
    WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN 'COMPLETED'
    WHEN ms.status = 'REJECTED' THEN 'REJECTED'
    WHEN ms.status = 'SUBMITTED'
      AND ms.submitted_by IS NOT NULL
      AND (
        coalesce(jsonb_array_length(ms.submitted_evaluations), 0) = 0
        OR ms.assessment_component_id = ac.id
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(ms.submitted_evaluations) AS entry
          WHERE entry ->> 'componentId' = ac.id::text
        )
      )
      THEN 'SUBMITTED'
    ELSE 'DRAFT'
  END::"public"."marksheet_status",
  1,
  CASE
    WHEN ms.status = 'SUBMITTED' THEN COALESCE((
      SELECT (entry ->> 'ownerUserId')::uuid
      FROM jsonb_array_elements(ms.submitted_evaluations) AS entry
      WHERE entry ->> 'componentId' = ac.id::text
      ORDER BY entry ->> 'submittedAt' DESC
      LIMIT 1
    ), ms.submitted_by)
    ELSE NULL
  END,
  CASE
    WHEN ms.status = 'SUBMITTED' THEN COALESCE((
      SELECT (entry ->> 'submittedAt')::timestamptz
      FROM jsonb_array_elements(ms.submitted_evaluations) AS entry
      WHERE entry ->> 'componentId' = ac.id::text
      ORDER BY entry ->> 'submittedAt' DESC
      LIMIT 1
    ), ms.submitted_at)
    ELSE NULL
  END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_at ELSE NULL END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_by ELSE NULL END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_at ELSE NULL END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_by ELSE NULL END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_at ELSE NULL END,
  CASE WHEN ms.status IN ('VERIFIED', 'PUBLISHED') THEN ms.verified_by ELSE NULL END,
  CASE WHEN ms.status = 'REJECTED' THEN ms.rejected_at ELSE NULL END,
  CASE WHEN ms.status = 'REJECTED' THEN ms.rejected_by ELSE NULL END,
  CASE WHEN ms.status = 'REJECTED' THEN ms.rejection_reason ELSE NULL END
FROM "public"."marks_sheets" ms
JOIN "public"."assessment_components" ac
  ON ac.school_id = ms.school_id
 AND ac.exam_subject_configuration_id = ms.exam_subject_configuration_id
ON CONFLICT ("school_id", "marks_sheet_id", "assessment_component_id") DO NOTHING;--> statement-breakpoint

-- Rebuild the pending cache from the authoritative rows so old JSON fallbacks
-- are no longer needed by the service.
UPDATE "public"."marks_sheets" ms
SET "submitted_evaluations" = COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
    'componentId', status.assessment_component_id,
    'ownerUserId', status.owner_user_id,
    'submittedAt', status.submitted_at,
    'version', status.version
  ) ORDER BY status.submitted_at)
  FROM "public"."marksheet_evaluation_statuses" status
  WHERE status.school_id = ms.school_id
    AND status.marks_sheet_id = ms.id
    AND status.status = 'SUBMITTED'
), '[]'::jsonb);--> statement-breakpoint
