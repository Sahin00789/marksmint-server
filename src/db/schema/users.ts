import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { userRoleEnum, userStatusEnum } from './enums.js';
import { schools } from './schools.js';

/**
 * Every account belongs to exactly one school. Teachers and admins share this
 * table; the only role split is `role`. Emails are globally unique in V1.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    role: userRoleEnum('role').notNull(),
    email: text('email').notNull(),
    googleId: text('google_id'),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    teacherCode: text('teacher_code'),
    designation: text('designation'),
    address: text('address'),
    qualification: text('qualification'),
    /**
     * Stored image reference used on admit cards, marksheets and ID cards.
     * New uploads hold a Cloudinary URL; older rows may still hold a data URL.
     */
    photoDataUrl: text('photo_data_url'),
    photoPublicId: text('photo_public_id'),
    signatureDataUrl: text('signature_data_url'),
    signaturePublicId: text('signature_public_id'),
    status: userStatusEnum('status').notNull().default('ACTIVE'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    deactivationReason: text('deactivation_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    uniqueIndex('users_google_id_uq')
      .on(t.googleId)
      .where(sql`${t.googleId} is not null`),
    unique('users_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('users_teacher_code_uq')
      .on(t.schoolId, t.teacherCode)
      .where(sql`${t.teacherCode} is not null`),
    index('users_school_role_status_idx').on(t.schoolId, t.role, t.status),
    index('users_school_full_name_idx').on(t.schoolId, t.fullName),
    check('users_email_lower', sql`${t.email} = lower(${t.email})`),
    check('users_failed_login_nonneg', sql`${t.failedLoginAttempts} >= 0`),
    check('users_full_name_len', sql`char_length(${t.fullName}) between 2 and 120`),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
