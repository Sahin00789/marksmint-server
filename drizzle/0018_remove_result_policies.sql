-- Remove result policies entirely. Grades are defined by school grading schemes
-- (mark-range to grade bands); exam result rules are fixed in the server.

ALTER TABLE "public"."examinations"
  DROP CONSTRAINT IF EXISTS "examinations_result_policy_fk";
ALTER TABLE "public"."examinations" DROP COLUMN IF EXISTS "result_policy_id";

ALTER TABLE "public"."result_publications"
  DROP CONSTRAINT IF EXISTS "result_publications_policy_fk";
ALTER TABLE "public"."result_publications" DROP COLUMN IF EXISTS "calculation_policy_id";

DROP TABLE IF EXISTS "public"."result_policies" CASCADE;
DROP TYPE IF EXISTS "public"."result_policy_scope";
