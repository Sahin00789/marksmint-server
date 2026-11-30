import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { academicYears } from './academic-years.js';
import { recordStatusEnum } from './enums.js';
import { schools } from './schools.js';
import { users } from './users.js';

/**
 * A class is a teaching group (`Class 5`). Sections do not exist in V1.
 * `level` provides ordering and drives promotion.
 */
export const classes = pgTable(
  'classes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    level: smallint('level').notNull(),
    status: recordStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('classes_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('classes_school_name_uq').on(t.schoolId, t.name),
    uniqueIndex('classes_school_level_uq').on(t.schoolId, t.level),
    index('classes_school_status_level_idx').on(t.schoolId, t.status, t.level),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'classes_created_by_fk',
    }).onDelete('restrict'),
    check('classes_name_len', sql`char_length(${t.name}) between 1 and 60`),
    check('classes_level_positive', sql`${t.level} > 0`),
  ],
);

export type SchoolClass = typeof classes.$inferSelect;
export type NewSchoolClass = typeof classes.$inferInsert;

/** Reusable subject identity; availability is class-specific via `classSubjects`. */
export const subjects = pgTable(
  'subjects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    status: recordStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('subjects_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('subjects_school_code_uq').on(t.schoolId, t.code),
    uniqueIndex('subjects_school_name_uq').on(t.schoolId, t.name),
    index('subjects_school_status_idx').on(t.schoolId, t.status),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'subjects_created_by_fk',
    }).onDelete('restrict'),
    check('subjects_name_len', sql`char_length(${t.name}) between 1 and 80`),
    check('subjects_code_len', sql`char_length(${t.code}) between 1 and 20`),
    check('subjects_code_upper', sql`${t.code} = upper(${t.code})`),
  ],
);

export type Subject = typeof subjects.$inferSelect;
export type NewSubject = typeof subjects.$inferInsert;

/**
 * Curriculum link between one academic year, class and subject. Compulsory
 * subjects are derived from this table; optional subjects additionally require
 * a `student_subject_registrations` row.
 */
export const classSubjects = pgTable(
  'class_subjects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    classId: uuid('class_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    isOptional: boolean('is_optional').notNull().default(false),
    /** Optional subjects only: include their marks in the result aggregate. */
    countInAggregate: boolean('count_in_aggregate').notNull().default(true),
    displayOrder: smallint('display_order').notNull().default(0),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('class_subjects_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('class_subjects_year_class_subject_uq').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
      t.subjectId,
    ),
    index('class_subjects_school_year_class_idx').on(t.schoolId, t.academicYearId, t.classId),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'class_subjects_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'class_subjects_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.subjectId],
      foreignColumns: [subjects.schoolId, subjects.id],
      name: 'class_subjects_subject_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'class_subjects_created_by_fk',
    }).onDelete('restrict'),
    check('class_subjects_display_order_nonneg', sql`${t.displayOrder} >= 0`),
  ],
);

export type ClassSubject = typeof classSubjects.$inferSelect;
export type NewClassSubject = typeof classSubjects.$inferInsert;
