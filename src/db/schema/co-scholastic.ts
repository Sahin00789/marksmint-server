import { sql } from 'drizzle-orm';
import {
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
import { classes } from './classes.js';
import { recordStatusEnum } from './enums.js';
import { schools } from './schools.js';
import { students } from './students.js';
import { users } from './users.js';

/**
 * Co-curricular activities are a separate catalogue from academic subjects.
 * They have their own table, API and class links so they can never enter
 * exam configurations, marksheets or result calculation.
 */
export const coScholasticActivities = pgTable(
  'co_scholastic_activities',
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
    unique('co_scholastic_activities_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('co_scholastic_activities_school_code_uq').on(t.schoolId, t.code),
    uniqueIndex('co_scholastic_activities_school_name_uq').on(t.schoolId, t.name),
    index('co_scholastic_activities_school_status_idx').on(t.schoolId, t.status),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'co_scholastic_activities_created_by_fk',
    }).onDelete('restrict'),
    check('co_scholastic_activities_name_len', sql`char_length(${t.name}) between 1 and 80`),
    check('co_scholastic_activities_code_len', sql`char_length(${t.code}) between 1 and 20`),
    check('co_scholastic_activities_code_upper', sql`${t.code} = upper(${t.code})`),
  ],
);

export type CoScholasticActivity = typeof coScholasticActivities.$inferSelect;
export type NewCoScholasticActivity = typeof coScholasticActivities.$inferInsert;

/**
 * Class-level availability of a co-curricular activity. Deliberately separate
 * from `class_subjects`; no optional flag or exam usage is involved.
 */
export const classCoScholasticActivities = pgTable(
  'class_co_scholastic_activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    classId: uuid('class_id').notNull(),
    activityId: uuid('activity_id').notNull(),
    displayOrder: smallint('display_order').notNull().default(0),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('class_co_scholastic_activities_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('class_co_activities_year_class_activity_uq').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
      t.activityId,
    ),
    index('class_co_activities_school_year_class_idx').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
    ),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'class_co_activities_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'class_co_activities_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.activityId],
      foreignColumns: [coScholasticActivities.schoolId, coScholasticActivities.id],
      name: 'class_co_activities_activity_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'class_co_activities_created_by_fk',
    }).onDelete('restrict'),
    check('class_co_activities_display_order_nonneg', sql`${t.displayOrder} >= 0`),
  ],
);

export type ClassCoScholasticActivity = typeof classCoScholasticActivities.$inferSelect;
export type NewClassCoScholasticActivity = typeof classCoScholasticActivities.$inferInsert;

/**
 * Per-student co-curricular results. These never enter marksheets, exams or
 * result calculation — they are stored separately from the academic domain.
 */
export const studentCoScholasticRecords = pgTable(
  'student_co_scholastic_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    classId: uuid('class_id').notNull(),
    studentId: uuid('student_id').notNull(),
    activityId: uuid('activity_id').notNull(),
    grade: text('grade').notNull(),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_co_scholastic_records_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('student_co_records_student_activity_uq').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
      t.studentId,
      t.activityId,
    ),
    index('student_co_records_school_year_class_idx').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
    ),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'student_co_records_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'student_co_records_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: 'student_co_records_student_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.activityId],
      foreignColumns: [coScholasticActivities.schoolId, coScholasticActivities.id],
      name: 'student_co_records_activity_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'student_co_records_created_by_fk',
    }).onDelete('restrict'),
    check('student_co_records_grade_abcd', sql`${t.grade} in ('A', 'B', 'C', 'D')`),
  ],
);

export type StudentCoScholasticRecord = typeof studentCoScholasticRecords.$inferSelect;
