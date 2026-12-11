import { randomUUID } from 'node:crypto';
import { db } from '../../db/db.js';
import { primaryAppOrigin } from '../../config/env.js';
import { type User } from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { invalidateUserAuth } from '../../shared/auth-cache.js';
import { duplicate, forbidden, invalidState, notFound } from '../../shared/errors.js';
import { queueMail, teacherWelcomeEmail } from '../../shared/mailer.js';
import { meta as pageMeta, parsePagination } from '../../shared/pagination.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './teachers.repository.js';
import type {
  createTeacherBodySchema,
  teacherReasonBodySchema,
  updateTeacherBodySchema,
} from './teachers.schemas.js';
import type { z } from 'zod';

type CreateTeacherInput = z.infer<typeof createTeacherBodySchema>;
type UpdateTeacherInput = z.infer<typeof updateTeacherBodySchema>;
type ReasonInput = z.infer<typeof teacherReasonBodySchema>;

function toTeacher(row: User) {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    teacherCode: row.teacherCode,
    address: row.address,
    qualification: row.qualification,
    status: row.status,
    emailVerifiedAt: row.emailVerifiedAt?.toISOString() ?? null,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assignmentSummary(row: Awaited<ReturnType<typeof repo.listAssignments>>[number]) {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    classId: row.classId,
    subjectId: row.subjectId,
    isActive: row.isActive,
  };
}

async function requireTeacher(schoolId: string, id: string): Promise<User> {
  const row = await repo.findTeacher(schoolId, id);
  if (!row) throw notFound('Teacher not found.');
  return row;
}

export async function listTeachers(
  auth: AuthContext,
  query: { q?: string; status?: 'ACTIVE' | 'INACTIVE' | 'LOCKED'; page?: number; pageSize?: number },
) {
  const pagination = parsePagination(query);
  const result = await repo.listTeachers(auth.school.id, {
    q: query.q,
    status: query.status,
    offset: pagination.offset,
    limit: pagination.limit,
  });
  return {
    rows: result.rows.map(toTeacher),
    meta: pageMeta(pagination.page, pagination.pageSize, result.total),
  };
}

export async function getTeacher(auth: AuthContext, id: string) {
  const teacher = await requireTeacher(auth.school.id, id);
  const [activeSessions, assignments] = await Promise.all([
    repo.countActiveSessions(auth.school.id, id),
    repo.listAssignments(auth.school.id, id),
  ]);
  return {
    ...toTeacher(teacher),
    activeSessions,
    assignments: assignments.map((row) => assignmentSummary(row)),
  };
}

export async function createTeacher(
  auth: AuthContext,
  input: CreateTeacherInput,
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden('Only school admins can add teachers.');
  if (!auth.user.emailVerifiedAt) {
    throw forbidden('Verify your email before adding teachers.');
  }
  if (await repo.findUserWithEmail(input.email)) {
    throw duplicate('A user with that email already exists.', [
      { path: 'email', message: 'Email already in use.' },
    ]);
  }

  try {
    const created = await db.transaction(async (tx) => {
      const teacher = await repo.insertTeacher(tx, {
        schoolId: auth.school.id,
        role: 'TEACHER',
        email: input.email,
        fullName: input.fullName,
        phone: input.phone ?? null,
        teacherCode: input.teacherCode ?? null,
        address: input.address ?? null,
        qualification: input.qualification ?? null,
        status: 'ACTIVE',
      });

      return {
        id: teacher.id,
        status: teacher.status,
        createdAt: teacher.createdAt.toISOString(),
      };
    });

    queueMail({
      to: input.email,
      ...teacherWelcomeEmail({
        schoolName: auth.school.name,
        teacherName: input.fullName,
        loginUrl: `${primaryAppOrigin}/auth/login`,
      }),
    });

    return created;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A user with that email or teacher code already exists.');
    }
    throw error;
  }
}

export async function updateTeacher(
  auth: AuthContext,
  id: string,
  input: UpdateTeacherInput,
  meta: RequestMeta,
) {
  const existing = await requireTeacher(auth.school.id, id);
  try {
    const updated = await repo.updateTeacher(db, auth.school.id, id, {
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.teacherCode !== undefined ? { teacherCode: input.teacherCode } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.qualification !== undefined ? { qualification: input.qualification } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw notFound('Teacher not found.');

    return toTeacher(updated);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('That teacher code is already in use.');
    throw error;
  }
}

export async function deactivateTeacher(
  auth: AuthContext,
  id: string,
  input: ReasonInput,
  meta: RequestMeta,
) {
  const existing = await requireTeacher(auth.school.id, id);
  if (existing.status === 'INACTIVE') throw invalidState('The teacher is already inactive.');
  await db.transaction(async (tx) => {
    await repo.updateTeacher(tx, auth.school.id, id, {
      status: 'INACTIVE',
      deactivatedAt: new Date(),
      deactivationReason: input.reason,
      updatedAt: new Date(),
    });
    await repo.revokeTeacherSessions(tx, auth.school.id, id, input.reason);
    const yearId = await repo.findActiveAcademicYearId(auth.school.id);
    if (yearId) {
      await repo.revokeAssignmentsForYear(
        tx,
        auth.school.id,
        id,
        yearId,
        input.reason,
        auth.user.id,
      );
    }

  });
  invalidateUserAuth(id);
  return toTeacher(await requireTeacher(auth.school.id, id));
}

export async function reactivateTeacher(
  auth: AuthContext,
  id: string,
  input: ReasonInput,
  meta: RequestMeta,
) {
  const existing = await requireTeacher(auth.school.id, id);
  if (existing.status === 'ACTIVE') throw invalidState('The teacher is already active.');
  const updated = await repo.updateTeacher(db, auth.school.id, id, {
    status: 'ACTIVE',
    deactivatedAt: null,
    deactivationReason: null,
    updatedAt: new Date(),
  });
  if (!updated) throw notFound('Teacher not found.');

  return toTeacher(updated);
}

export async function revokeTeacherSessions(
  auth: AuthContext,
  id: string,
  input: ReasonInput,
  meta: RequestMeta,
) {
  const teacher = await requireTeacher(auth.school.id, id);
  await repo.revokeTeacherSessions(db, auth.school.id, id, input.reason);
  invalidateUserAuth(id);
}

export async function getTeacherAssignments(
  auth: AuthContext,
  id: string,
  academicYearId?: string,
) {
  await requireTeacher(auth.school.id, id);
  const rows = await repo.listAssignments(auth.school.id, id, academicYearId);
  return {
    subjectAssignments: rows.map((row) => assignmentSummary(row)),
  };
}

