-- Accounts are passwordless: teachers are added directly by an admin and sign
-- in with an email OTP or Google OAuth. Remove password credentials and the
-- invitation flow, including their enum values.

-- Drop the invitation self-reference before removing its columns.
ALTER TABLE "public"."users"
  DROP CONSTRAINT IF EXISTS "users_invited_by_fk",
  DROP COLUMN IF EXISTS "invited_by",
  DROP COLUMN IF EXISTS "password_hash",
  DROP COLUMN IF EXISTS "must_change_password";

-- Retire tokens issued by the removed password-reset and invitation flows.
DELETE FROM "public"."auth_tokens" WHERE "purpose" IN ('PASSWORD_RESET', 'TEACHER_INVITE');

ALTER TYPE "public"."auth_token_purpose" RENAME TO "auth_token_purpose_legacy";
CREATE TYPE "public"."auth_token_purpose" AS ENUM ('EMAIL_VERIFICATION', 'EMAIL_OTP');
ALTER TABLE "public"."auth_tokens" ALTER COLUMN "purpose" DROP DEFAULT;
ALTER TABLE "public"."auth_tokens"
  ALTER COLUMN "purpose" TYPE "public"."auth_token_purpose"
  USING "purpose"::text::"public"."auth_token_purpose";
DROP TYPE "public"."auth_token_purpose_legacy";

-- An account still marked INVITED could never sign in. Keep the row but mark
-- it inactive so it can be reactivated by an admin if needed.
UPDATE "public"."users" SET "status" = 'INACTIVE' WHERE "status" = 'INVITED';

ALTER TYPE "public"."user_status" RENAME TO "user_status_legacy";
CREATE TYPE "public"."user_status" AS ENUM ('ACTIVE', 'INACTIVE', 'LOCKED');
ALTER TABLE "public"."users" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "public"."users"
  ALTER COLUMN "status" TYPE "public"."user_status"
  USING "status"::text::"public"."user_status";
ALTER TABLE "public"."users" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
DROP TYPE "public"."user_status_legacy";
