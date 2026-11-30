-- Migration 0002: Passwordless Auth (Email OTP + Google OAuth, Device-Bound Refresh Tokens)

-- 1. Make password_hash nullable for passwordless authentication
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;

-- 2. Add google_id to users for Google OAuth Authorization Code flow
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "google_id" text;
CREATE UNIQUE INDEX IF NOT EXISTS "users_google_id_uq" ON "users" ("google_id") WHERE "google_id" IS NOT NULL;

-- 3. Add device_id to user_sessions (refresh token is bound to deviceid)
ALTER TABLE "user_sessions" ADD COLUMN IF NOT EXISTS "device_id" text;
UPDATE "user_sessions" SET "device_id" = 'default-device' WHERE "device_id" IS NULL;
ALTER TABLE "user_sessions" ALTER COLUMN "device_id" SET NOT NULL;

-- 4. Allow expires_at to be NULL on user_sessions since refresh token has no expiry
ALTER TABLE "user_sessions" ALTER COLUMN "expires_at" DROP NOT NULL;

-- 5. Add EMAIL_OTP to auth_token_purpose enum
ALTER TYPE "auth_token_purpose" ADD VALUE IF NOT EXISTS 'EMAIL_OTP';
