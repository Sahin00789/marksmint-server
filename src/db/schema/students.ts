import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { academicYears } from './academic-years.js';
import { classes } from './classes.js';
import { genderEnum, studentStatusEnum } from './enums.js';
import { schools } from './schools.js';
import { users } from './users.js';

/**
 * Permanent student identity plus current class placement. Historical placement
 * is not tracked separately; promotion/transfer updates these columns.
 */
export const students = pgTable(
  'students',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    fullName: text('full_name').notNull(),
    dateOfBirth: date('date_of_birth', { mode: 'string' }).notNull(),
    gender: genderEnum('gender').notNull(),
    guardianName: text('guardian_name').notNull(),
    guardianMobile: text('guardian_mobile'),
    email: text('email'),
    address: text('address'),
    /** Cloudinary-hosted student photo used on roster cards, ID cards and admit cards. */
    photoUrl: text('photo_url'),
    photoPublicId: text('photo_public_id'),
    academicYearId: uuid('academic_year_id'),
    classId: uuid('class_id'),
    rollNumber: text('roll_number'),
    status: studentStatusEnum('status').notNull().default('ACTIVE'),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    deactivationReason: text('deactivation_reason'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('students_school_id_id_uq').on(t.schoolId, t.id),
    index('students_school_status_name_idx').on(t.schoolId, t.status, t.fullName),
    index('students_school_year_class_status_idx').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
      t.status,
    ),
    uniqueIndex('students_class_roll_uq')
      .on(t.schoolId, t.academicYearId, t.classId, t.rollNumber)
      .where(
        sql`${t.academicYearId} is not null and ${t.classId} is not null and ${t.rollNumber} is not null`,
      ),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'students_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'students_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'students_created_by_fk',
    }).onDelete('restrict'),
    check('students_full_name_len', sql`char_length(${t.fullName}) between 2 and 120`),
    check('students_guardian_name_len', sql`char_length(${t.guardianName}) between 2 and 120`),
    check('students_dob_after_min', sql`${t.dateOfBirth} > DATE '1900-01-01'`),
    check(
      'students_placement_shape',
      sql`(${t.academicYearId} is null and ${t.classId} is null) or (${t.academicYearId} is not null and ${t.classId} is not null)`,
    ),
    check(
      'students_roll_len',
      sql`${t.rollNumber} is null or char_length(${t.rollNumber}) between 1 and 20`,
    ),
    check(
      'students_roll_regex',
      sql`${t.rollNumber} is null or ${t.rollNumber} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$'`,
    ),
    check(
      'students_guardian_mobile_format',
      sql`${t.guardianMobile} is null or ${t.guardianMobile} ~ '^\\+?[0-9 -]{6,20}$'`,
    ),
    check(
      'students_email_lower',
      sql`${t.email} is null or ${t.email} = lower(${t.email})`,
    ),
  ],
);

export type Student = typeof students.$inferSelect;
export type NewStudent = typeof students.$inferInsert;
