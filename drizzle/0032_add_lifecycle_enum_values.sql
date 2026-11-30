-- Enum values must be committed before they can be used by later statements.
-- The migration runner applies each file in its own transaction, so these ADD
-- VALUE statements live in a separate file ahead of the lifecycle migration.

ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'CHANGES_REQUESTED';
ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'CORRECTION_REQUESTED';
ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'CORRECTION_OPEN';
ALTER TYPE "public"."marksheet_status" ADD VALUE IF NOT EXISTS 'CORRECTION_SUBMITTED';
ALTER TYPE "public"."mark_entry_status" ADD VALUE IF NOT EXISTS 'MISSING';
