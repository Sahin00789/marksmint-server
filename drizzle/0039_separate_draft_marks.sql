-- Separate draft workspace from accepted marks.
-- Rapid/Excel/grid writes go to *_draft tables; on accept they are promoted
-- into student_marks and the drafts are cleared (with an audit trail).

CREATE TABLE IF NOT EXISTS "public"."student_mark_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "marks_sheet_id" uuid NOT NULL,
  "student_id" uuid NOT NULL,
  "status" "mark_entry_status" DEFAULT 'NOT_ENTERED' NOT NULL,
  "total_obtained" numeric(7,2),
  "note" text,
  "last_updated_source" "marks_entry_source",
  "entered_by" uuid,
  "entered_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "student_mark_drafts_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "student_mark_drafts_sheet_student_uq" UNIQUE("school_id","marks_sheet_id","student_id"),
  CONSTRAINT "student_mark_drafts_total_nonneg" CHECK ("total_obtained" is null or "total_obtained" >= 0),
  CONSTRAINT "student_mark_drafts_status_total_consistency" CHECK (("status" = 'PRESENT' and "total_obtained" is not null) or ("status" <> 'PRESENT' and "total_obtained" is null)),
  CONSTRAINT "student_mark_drafts_note_len" CHECK ("note" is null or char_length("note") <= 500)
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."student_mark_component_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "student_mark_draft_id" uuid NOT NULL,
  "assessment_component_id" uuid NOT NULL,
  "status" "mark_entry_status" DEFAULT 'NOT_ENTERED' NOT NULL,
  "obtained_marks" numeric(7,2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "student_mark_component_drafts_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "student_mark_component_drafts_mark_component_uq" UNIQUE("school_id","student_mark_draft_id","assessment_component_id"),
  CONSTRAINT "student_mark_component_drafts_obtained_nonneg" CHECK ("obtained_marks" is null or "obtained_marks" >= 0)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "student_mark_drafts_sheet_status_idx" ON "public"."student_mark_drafts" USING btree ("school_id","marks_sheet_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "student_mark_component_drafts_mark_idx" ON "public"."student_mark_component_drafts" USING btree ("school_id","student_mark_draft_id");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_drafts"
    ADD CONSTRAINT "student_mark_drafts_marksheet_fk"
    FOREIGN KEY ("school_id","marks_sheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_drafts"
    ADD CONSTRAINT "student_mark_drafts_student_fk"
    FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_drafts"
    ADD CONSTRAINT "student_mark_drafts_entered_by_fk"
    FOREIGN KEY ("school_id","entered_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_component_drafts"
    ADD CONSTRAINT "student_mark_component_drafts_student_mark_fk"
    FOREIGN KEY ("school_id","student_mark_draft_id") REFERENCES "public"."student_mark_drafts"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."student_mark_component_drafts"
    ADD CONSTRAINT "student_mark_component_drafts_component_fk"
    FOREIGN KEY ("school_id","assessment_component_id") REFERENCES "public"."assessment_components"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

-- Move existing unaccepted rows into the draft workspace. Correction mode
-- bypasses the legacy editable-state triggers while rows are moved.
SELECT set_config('app.correction_mode', 'on', true);--> statement-breakpoint

CREATE TEMP TABLE draft_id_map ON COMMIT DROP AS
SELECT sm.id AS old_id, gen_random_uuid() AS new_id
FROM "public"."student_marks" sm
JOIN "public"."marks_sheets" ms
  ON ms.school_id = sm.school_id AND ms.id = sm.marks_sheet_id
WHERE ms.status IN ('DRAFT', 'REJECTED', 'SUBMITTED');--> statement-breakpoint

INSERT INTO "public"."student_mark_drafts"
  ("id", "school_id", "marks_sheet_id", "student_id", "status", "total_obtained", "note", "last_updated_source", "entered_by", "entered_at", "created_at", "updated_at")
SELECT
  map.new_id, sm.school_id, sm.marks_sheet_id, sm.student_id, sm.status,
  sm.total_obtained, sm.note, sm.last_updated_source, sm.entered_by, sm.entered_at,
  now(), sm.updated_at
FROM draft_id_map map
JOIN "public"."student_marks" sm ON sm.id = map.old_id;--> statement-breakpoint

INSERT INTO "public"."student_mark_component_drafts"
  ("id", "school_id", "student_mark_draft_id", "assessment_component_id", "status", "obtained_marks", "created_at", "updated_at")
SELECT
  gen_random_uuid(), smc.school_id, map.new_id, smc.assessment_component_id,
  smc.status, smc.obtained_marks, smc.created_at, smc.updated_at
FROM "public"."student_mark_components" smc
JOIN draft_id_map map ON map.old_id = smc.student_mark_id;--> statement-breakpoint

DELETE FROM "public"."student_mark_components"
WHERE "student_mark_id" IN (SELECT old_id FROM draft_id_map);--> statement-breakpoint

DELETE FROM "public"."student_marks"
WHERE "id" IN (SELECT old_id FROM draft_id_map);--> statement-breakpoint

DROP TABLE draft_id_map;
