-- Migration 0048: Track Cloudinary public IDs so replaced/removed images can be
-- deleted from storage instead of remaining as orphaned assets.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "photo_public_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signature_public_id" text;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "logo_public_id" text;
