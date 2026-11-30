import { date, foreignKey, index, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { academicYears } from './academic-years.js';
import { classes, subjects } from './classes.js';
import { studentSubjectStatusEnum } from './enums.js';
import { students } from './students.js';
import { users } from './users.js';

/**
 * A student's explicit optional-subject choice for one academic year. Compulsory
 * subjects are derived from `class_subjects` and need no row here.
 */
export const studentSubjectRegistrations = pgTable(
  'student_subject_registrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    studentId: uuid('student_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    classId: uuid('class_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    status: studentSubjectStatusEnum('status').notNull().default('ACTIVE'),
    registeredOn: date('registered_on', { mode: 'string' }).notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_subject_registrations_school_id_id_uq').on(t.schoolId, t.id),
    unique('student_subject_registrations_student_subject_uq').on(
      t.schoolId,
      t.studentId,
      t.academicYearId,
      t.subjectId,
    ),
    index('student_subject_registrations_student_status_idx').on(
      t.schoolId,
      t.studentId,
      t.status,
    ),
    index('student_subject_registrations_class_status_idx').on(
      t.schoolId,
      t.academicYearId,
      t.classId,
      t.status,
    ),
    index('student_subject_registrations_subject_status_idx').on(
      t.schoolId,
      t.subjectId,
      t.status,
    ),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: 'student_subject_registrations_student_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'student_subject_registrations_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'student_subject_registrations_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.subjectId],
      foreignColumns: [subjects.schoolId, subjects.id],
      name: 'student_subject_registrations_subject_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'student_subject_registrations_created_by_fk',
    }).onDelete('restrict'),
  ],
);

export type StudentSubjectRegistration = typeof studentSubjectRegistrations.$inferSelect;
export type NewStudentSubjectRegistration = typeof studentSubjectRegistrations.$inferInsert;
