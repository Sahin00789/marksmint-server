import { db } from '../../db/db.js';
import { type Subject } from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { duplicate, invalidState, notFound } from '../../shared/errors.js';
import { meta as pageMeta, parsePagination } from '../../shared/pagination.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './subjects.repository.js';
import type { createSubjectBodySchema, updateSubjectBodySchema } from './subjects.schemas.js';
import type { z } from 'zod';

type CreateSubjectInput = z.infer<typeof createSubjectBodySchema>;
type UpdateSubjectInput = z.infer<typeof updateSubjectBodySchema>;

function toSubject(row: Subject) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function requireSubject(schoolId: string, id: string): Promise<Subject> {
  const row = await repo.findSubject(schoolId, id);
  if (!row) throw notFound('Subject not found.');
  return row;
}

export async function listSubjects(
  auth: AuthContext,
  query: {
    q?: string;
    status?: 'ACTIVE' | 'ARCHIVED';
    page?: number;
    pageSize?: number;
  },
) {
  const pagination = parsePagination(query);
  const result = await repo.listSubjects(auth.school.id, {
    q: query.q,
    status: query.status,
    offset: pagination.offset,
    limit: pagination.limit,
  });
  return {
    rows: result.rows.map(toSubject),
    meta: pageMeta(pagination.page, pagination.pageSize, result.total),
  };
}

export async function getSubject(auth: AuthContext, id: string) {
  return toSubject(await requireSubject(auth.school.id, id));
}

export async function createSubject(
  auth: AuthContext,
  input: CreateSubjectInput,
  meta: RequestMeta,
) {
  try {
    const row = await repo.insertSubject(db, {
      schoolId: auth.school.id,
      name: input.name,
      code: input.code,
      status: input.status ?? 'ACTIVE',
      createdBy: auth.user.id,
    });

    return toSubject(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('A subject with that code or name already exists.');
    throw error;
  }
}

export async function updateSubject(
  auth: AuthContext,
  id: string,
  input: UpdateSubjectInput,
  meta: RequestMeta,
) {
  const existing = await requireSubject(auth.school.id, id);
  if (input.status === 'ARCHIVED' && existing.status !== 'ARCHIVED') {
    const dependencyCount = await repo.activeDependencyCount(auth.school.id, id);
    if (dependencyCount > 0) {
      throw invalidState(
        'Remove active class curriculum and teacher assignments before archiving this subject.',
      );
    }
  }
  try {
    const updated = await repo.updateSubject(db, auth.school.id, id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw notFound('Subject not found.');

    return toSubject(updated);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('A subject with that code or name already exists.');
    throw error;
  }
}
