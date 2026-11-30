import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { authTokenPurposeEnum } from './enums.js';
import { users } from './users.js';

/**
 * Opaque refresh sessions. Tokens are hash-only at rest and rotate on every
 * refresh; reuse of a rotated token revokes the whole family.
 */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    userId: uuid('user_id').notNull(),
    familyId: uuid('family_id').notNull(),
    rotatedFromId: uuid('rotated_from_id'),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    csrfTokenHash: text('csrf_token_hash').notNull(),
    deviceId: text('device_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    reuseDetectedAt: timestamp('reuse_detected_at', { withTimezone: true }),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_sessions_refresh_token_uq').on(t.refreshTokenHash),
    // One active sign-in per user + device. Refresh rotates this row in place
    // instead of appending a new one, so a device never produces duplicate cards.
    uniqueIndex('user_sessions_active_device_uq')
      .on(t.userId, t.deviceId)
      .where(sql`${t.revokedAt} is null`),
    unique('user_sessions_school_id_id_uq').on(t.schoolId, t.id),
    index('user_sessions_user_created_idx').on(t.userId, t.createdAt),
    index('user_sessions_family_idx').on(t.familyId),
    index('user_sessions_live_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.revokedAt} is null`),
    foreignKey({
      columns: [t.schoolId, t.userId],
      foreignColumns: [users.schoolId, users.id],
      name: 'user_sessions_user_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.rotatedFromId],
      foreignColumns: [t.id],
      name: 'user_sessions_rotated_from_fk',
    }).onDelete('restrict'),
  ],
);

export type UserSession = typeof userSessions.$inferSelect;
export type NewUserSession = typeof userSessions.$inferInsert;

/** Single-use email verification and email-OTP tokens. */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    userId: uuid('user_id').notNull(),
    purpose: authTokenPurposeEnum('purpose').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdIpHash: text('created_ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('auth_tokens_token_hash_uq').on(t.tokenHash),
    unique('auth_tokens_school_id_id_uq').on(t.schoolId, t.id),
    index('auth_tokens_user_purpose_idx').on(t.userId, t.purpose),
    index('auth_tokens_expiry_idx').on(t.expiresAt),
    foreignKey({
      columns: [t.schoolId, t.userId],
      foreignColumns: [users.schoolId, users.id],
      name: 'auth_tokens_user_fk',
    }).onDelete('restrict'),
  ],
);

export type AuthToken = typeof authTokens.$inferSelect;
export type NewAuthToken = typeof authTokens.$inferInsert;
