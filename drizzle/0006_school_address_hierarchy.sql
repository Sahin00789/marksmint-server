-- Migration 0006: Institution address hierarchy for school registration
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "district" text;
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "block" text;
