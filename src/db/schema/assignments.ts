import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { classes, subjects } from './classes.js';
import { users } from './users.js';

/**
 * Grants one teacher permission to teach one subject in one class for one
 * academic year.
 */
export const teacherSubjectAssignments = pgTable(
  'teacher_subject_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    academicYearId: uuid('academic_year_id').notNull(),
    teacherId: uuid('teacher_id').notNull(),
    classId: uuid('class_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    assignedBy: uuid('assigned_by').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    revokedBy: uuid('revoked_by'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    unique('teacher_subject_assignments_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('teacher_subject_assignments_active_uq')
      .on(t.schoolId, t.academicYearId, t.teacherId, t.classId, t.subjectId)
      .where(sql`${t.isActive}`),
    index('teacher_subject_assignments_teacher_active_idx').on(
      t.schoolId,
      t.teacherId,
      t.isActive,
    ),
    index('teacher_subject_assignments_class_active_idx').on(t.schoolId, t.classId, t.isActive),
    index('teacher_subject_assignments_year_subject_idx').on(
      t.schoolId,
      t.academicYearId,
      t.subjectId,
    ),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'teacher_subject_assignments_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.teacherId],
      foreignColumns: [users.schoolId, users.id],
      name: 'teacher_subject_assignments_teacher_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'teacher_subject_assignments_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.subjectId],
      foreignColumns: [subjects.schoolId, subjects.id],
      name: 'teacher_subject_assignments_subject_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.assignedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'teacher_subject_assignments_assigned_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.revokedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'teacher_subject_assignments_revoked_by_fk',
    }).onDelete('restrict'),
  ],
);

export type TeacherSubjectAssignment = typeof teacherSubjectAssignments.$inferSelect;
export type NewTeacherSubjectAssignment = typeof teacherSubjectAssignments.$inferInsert;
