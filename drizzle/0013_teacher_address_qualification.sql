-- Migration 0013: Store optional teacher address and qualification details.
ALTER TABLE "users" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "qualification" text;
