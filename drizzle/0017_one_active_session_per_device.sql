-- Migration 0017: One active sign-in per user + device.
--
-- Refresh used to append a new user_sessions row on every rotation and only set
-- rotated_at on the old row. Because the old rows were never revoked, the
-- devices screen showed several cards for the same physical device. Rotations
-- now update the existing row in place, and this unique partial index enforces
-- the rule at the database level.

-- Keep the newest usable row per (user_id, device_id); revoke any duplicates.
WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY user_id, device_id
      ORDER BY
        (rotated_at IS NULL) DESC,
        last_used_at DESC NULLS LAST,
        created_at DESC,
        id DESC
    ) AS rn
  FROM user_sessions
  WHERE revoked_at IS NULL
)
UPDATE user_sessions s
SET
  revoked_at = CASE WHEN r.rn > 1 THEN now() ELSE NULL END,
  revoked_reason = CASE WHEN r.rn > 1 THEN 'DEDUPED_ACTIVE_DEVICE' ELSE NULL END,
  rotated_at = NULL,
  rotated_from_id = NULL
FROM ranked r
WHERE s.id = r.id;--> statement-breakpoint

-- A revoked row is history and may share a device with a fresh sign-in.
CREATE UNIQUE INDEX IF NOT EXISTS "user_sessions_active_device_uq"
  ON "user_sessions" USING btree ("user_id", "device_id")
  WHERE "revoked_at" IS NULL;--> statement-breakpoint
