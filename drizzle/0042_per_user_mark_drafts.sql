-- Per-user draft marks. Every authorized actor (teacher or school admin) owns
-- an independent draft for each marksheet. Accepted marks remain shared in
-- student_marks; only the submitted owner's draft is promoted on approval.

ALTER TABLE "public"."student_mark_drafts"
  ADD COLUMN IF NOT EXISTS "owner_user_id" uuid;--> statement-breakpoint

-- Existing staged drafts belong to the user who last entered them. Fall back
-- to the marksheet submitter/editor, then to any surviving user in the school.
UPDATE "public"."student_mark_drafts" d
SET "owner_user_id" = COALESCE(d.entered_by, ms.submitted_by, ms.last_modified_by, ms.created_by)
FROM "public"."marks_sheets" ms
WHERE d.school_id = ms.school_id
  AND d.marks_sheet_id = ms.id
  AND d.owner_user_id IS NULL;--> statement-breakpoint

UPDATE "public"."student_mark_drafts" d
SET "owner_user_id" = (
  SELECT u.id FROM "public"."users" u
  WHERE u.school_id = d.school_id
  ORDER BY (u.role = 'SCHOOL_ADMIN') DESC, u.created_at ASC
  LIMIT 1
)
WHERE d.owner_user_id IS NULL;--> statement-breakpoint

-- Orphaned staging rows (their school/user was removed without cleaning drafts)
-- cannot satisfy the owner FK and are not recoverable. Drop their components
-- first so the draft FK is released.
DELETE FROM "public"."student_mark_component_drafts" c
USING "public"."student_mark_drafts" d
WHERE c.school_id = d.school_id
  AND c.student_mark_draft_id = d.id
  AND NOT EXISTS (SELECT 1 FROM "public"."users" u WHERE u.school_id = d.school_id);--> statement-breakpoint

DELETE FROM "public"."student_mark_drafts" d
WHERE NOT EXISTS (SELECT 1 FROM "public"."users" u WHERE u.school_id = d.school_id);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "public"."student_mark_drafts" WHERE owner_user_id IS NULL) THEN
    RAISE EXCEPTION 'student_mark_drafts: cannot resolve a draft owner for every row';
  END IF;
END $$;--> statement-breakpoint

ALTER TABLE "public"."student_mark_drafts"
  ALTER COLUMN "owner_user_id" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "public"."student_mark_drafts"
  DROP CONSTRAINT IF EXISTS "student_mark_drafts_sheet_student_uq";--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "student_mark_drafts_sheet_student_owner_uq"
  ON "public"."student_mark_drafts" USING btree ("school_id", "marks_sheet_id", "student_id", "owner_user_id");--> statement-breakpoint

DROP INDEX IF EXISTS "public"."student_mark_drafts_sheet_status_idx";--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "student_mark_drafts_sheet_owner_status_idx"
  ON "public"."student_mark_drafts" USING btree ("school_id", "marks_sheet_id", "owner_user_id", "status");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_drafts"
    ADD CONSTRAINT "student_mark_drafts_owner_fk"
    FOREIGN KEY ("school_id", "owner_user_id") REFERENCES "public"."users"("school_id", "id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
