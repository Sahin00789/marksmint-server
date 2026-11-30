-- Migration 0015: User profile fields used by admit cards, marksheets and ID cards.
ALTER TABLE "users" ADD COLUMN "designation" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_data_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signature_data_url" text;
