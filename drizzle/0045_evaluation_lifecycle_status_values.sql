-- Evaluation lifecycle needs two distinct terminal states: APPROVED (marks
-- accepted) and COMPLETED (evaluation finalized). Keep this as a standalone
-- migration so the new values are committed before 0046 uses them.
ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'APPROVED';--> statement-breakpoint
ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'COMPLETED';--> statement-breakpoint
