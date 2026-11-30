import { and, eq } from 'drizzle-orm';
import { db } from '../../db/db.js';
import {
  academicYears,
  classSubjects,
  classes,
  subjects,
  users,
} from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { assignmentConflict, invalidState, notFound } from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './assignments.repository.js';
import type {
  createSubjectAssignmentBodySchema,
  revokeAssignmentBodySchema,
} from './assignments.schemas.js';
import type { z } from 'zod';

type CreateSubjectAssignmentInput = z.infer<typeof createSubjectAssignmentBodySchema>;
type RevokeAssignmentInput = z.infer<typeof revokeAssignmentBodySchema>;

function toSubjectAssignment(row: repo.SubjectAssignmentRow) {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    teacherId: row.teacherId,
    teacherName: row.teacherName,
    classId: row.classId,
    className: row.className,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    isActive: row.isActive,
    assignedAt: row.assignedAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedReason: row.revokedReason,
  };
}

async function requireActiveYear(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .limit(1);
  if (!row) throw notFound('Academic year not found.');
  if (row.status !== 'ACTIVE') throw invalidState('Assignments can only be created in the active year.');
  return row;
}

async function requireActiveTeacher(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.schoolId, schoolId), eq(users.id, id), eq(users.role, 'TEACHER')))
    .limit(1);
  if (!row) throw notFound('Teacher not found.');
  if (row.status !== 'ACTIVE') throw invalidState('Only active teachers can be assigned.');
  return row;
}

async function requireActiveClass(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, id)))
    .limit(1);
  if (!row) throw notFound('Class not found.');
  if (row.status !== 'ACTIVE') throw invalidState('Archived classes cannot be assigned.');
  return row;
}

async function requireActiveSubject(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.schoolId, schoolId), eq(subjects.id, id)))
    .limit(1);
  if (!row) throw notFound('Subject not found.');
  if (row.status !== 'ACTIVE') throw invalidState('Archived subjects cannot be assigned.');
  return row;
}

async function requireClassSubject(
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
) {
  const [row] = await db
    .select()
    .from(classSubjects)
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.academicYearId, academicYearId),
        eq(classSubjects.classId, classId),
        eq(classSubjects.subjectId, subjectId),
      ),
    )
    .limit(1);
  if (!row) {
    throw invalidState('Add the subject to the class curriculum for this year first.');
  }
  return row;
}

export async function listSubjectAssignments(
  auth: AuthContext,
  filters: {
    teacherId?: string;
    classId?: string;
    subjectId?: string;
    academicYearId?: string;
    isActive?: 'true' | 'false';
  },
) {
  const rows = await repo.listSubjectAssignments(auth.school.id, {
    teacherId: filters.teacherId,
    classId: filters.classId,
    subjectId: filters.subjectId,
    academicYearId: filters.academicYearId,
    isActive: filters.isActive === undefined ? undefined : filters.isActive === 'true',
  });
  return rows.map(toSubjectAssignment);
}

export async function createSubjectAssignment(
  auth: AuthContext,
  input: CreateSubjectAssignmentInput,
  meta: RequestMeta,
) {
  await Promise.all([
    requireActiveYear(auth.school.id, input.academicYearId),
    requireActiveTeacher(auth.school.id, input.teacherId),
    requireActiveClass(auth.school.id, input.classId),
    requireActiveSubject(auth.school.id, input.subjectId),
    requireClassSubject(
      auth.school.id,
      input.academicYearId,
      input.classId,
      input.subjectId,
    ),
  ]);
  try {
    const row = await repo.insertSubjectAssignment(db, {
      schoolId: auth.school.id,
      academicYearId: input.academicYearId,
      teacherId: input.teacherId,
      classId: input.classId,
      subjectId: input.subjectId,
      isActive: true,
      assignedBy: auth.user.id,
    });

    const created = await repo.findSubjectAssignment(auth.school.id, row.id);
    if (!created) throw notFound('Assignment not found.');
    return toSubjectAssignment(created);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw assignmentConflict('This teacher already has this subject in this class.');
    }
    throw error;
  }
}

export async function revokeSubjectAssignment(
  auth: AuthContext,
  id: string,
  input: RevokeAssignmentInput,
  meta: RequestMeta,
) {
  const existing = await repo.findSubjectAssignment(auth.school.id, id);
  if (!existing) throw notFound('Assignment not found.');
  if (!existing.isActive) throw invalidState('This assignment is already revoked.');
  const updated = await repo.revokeSubjectAssignment(
    db,
    auth.school.id,
    id,
    auth.user.id,
    input.reason ?? null,
  );
  if (!updated) throw notFound('Assignment not found.');

  const row = await repo.findSubjectAssignment(auth.school.id, id);
  if (!row) throw notFound('Assignment not found.');
  return toSubjectAssignment(row);
}

