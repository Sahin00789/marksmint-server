-- Lightweight marks update requests with separate submitter and processor.

DO $$ BEGIN
  CREATE TYPE "public"."mark_update_request_status" AS ENUM('SUBMITTED', 'ACCEPTED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."marks_update_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL,
  "marksheet_id" uuid NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "requested_by" uuid NOT NULL,
  "reason" text NOT NULL,
  "proposed_entries" jsonb NOT NULL,
  "status" "mark_update_request_status" DEFAULT 'SUBMITTED' NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_by" uuid,
  "processed_at" timestamp with time zone,
  "processing_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "marks_update_requests_school_id_id_uq" UNIQUE("school_id","id"),
  CONSTRAINT "marks_update_requests_reason_len" CHECK (char_length("reason") between 3 and 500),
  CONSTRAINT "marks_update_requests_version_positive" CHECK ("version" >= 1)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "marks_update_requests_sheet_status_idx"
  ON "public"."marks_update_requests" USING btree ("school_id","marksheet_id","status","submitted_at");--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_update_requests"
    ADD CONSTRAINT "marks_update_requests_marksheet_fk"
    FOREIGN KEY ("school_id","marksheet_id") REFERENCES "public"."marks_sheets"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_update_requests"
    ADD CONSTRAINT "marks_update_requests_requested_by_fk"
    FOREIGN KEY ("school_id","requested_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "public"."marks_update_requests"
    ADD CONSTRAINT "marks_update_requests_processed_by_fk"
    FOREIGN KEY ("school_id","processed_by") REFERENCES "public"."users"("school_id","id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
