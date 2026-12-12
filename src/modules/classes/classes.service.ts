import { db } from '../../db/db.js';
import { academicYears, subjects, type ClassSubject, type SchoolClass } from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { duplicate, invalidState, notFound, validationError } from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { deleteSubjectConfigTrees } from '../examinations/examinations.service.js';
import * as repo from './classes.repository.js';
import type {
  createClassBodySchema,
  createClassSubjectBodySchema,
  saveClassSubjectsBodySchema,
  updateClassBodySchema,
  updateClassSubjectBodySchema,
} from './classes.schemas.js';
import type { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';

type CreateClassInput = z.infer<typeof createClassBodySchema>;
type UpdateClassInput = z.infer<typeof updateClassBodySchema>;
type CreateClassSubjectInput = z.infer<typeof createClassSubjectBodySchema>;
type UpdateClassSubjectInput = z.infer<typeof updateClassSubjectBodySchema>;

function toClass(row: SchoolClass) {
  return {
    id: row.id,
    name: row.name,
    level: row.level,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toClassSubject(row: repo.ClassSubjectRow) {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    classId: row.classId,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    subjectCode: row.subjectCode,
    subjectStatus: row.subjectStatus,
    isOptional: row.isOptional,
    countInAggregate: row.countInAggregate,
    displayOrder: row.displayOrder,
    examUsageCount: 0,
  };
}

async function requireClass(schoolId: string, id: string): Promise<SchoolClass> {
  const row = await repo.findClass(schoolId, id);
  if (!row) throw notFound('Class not found.');
  return row;
}

async function requireYear(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .limit(1);
  if (!row) throw notFound('Academic year not found.');
  return row;
}

async function requireSubject(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.schoolId, schoolId), eq(subjects.id, id)))
    .limit(1);
  if (!row) throw notFound('Subject not found.');
  return row;
}

function serializeClassSubject(row: ClassSubject) {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    classId: row.classId,
    subjectId: row.subjectId,
    isOptional: row.isOptional,
    countInAggregate: row.countInAggregate,
    displayOrder: row.displayOrder,
  };
}

export async function listClasses(
  auth: AuthContext,
  status?: 'ACTIVE' | 'ARCHIVED',
) {
  return (await repo.listClasses(auth.school.id, status)).map(toClass);
}

export async function getClass(auth: AuthContext, id: string) {
  return toClass(await requireClass(auth.school.id, id));
}

export async function createClass(
  auth: AuthContext,
  input: CreateClassInput,
  meta: RequestMeta,
) {
  try {
    const row = await repo.insertClass(db, {
      schoolId: auth.school.id,
      name: input.name,
      level: input.level,
      status: input.status ?? 'ACTIVE',
      createdBy: auth.user.id,
    });

    return toClass(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A class with that name or level already exists.');
    }
    throw error;
  }
}

export async function updateClass(
  auth: AuthContext,
  id: string,
  input: UpdateClassInput,
  meta: RequestMeta,
) {
  const existing = await requireClass(auth.school.id, id);
  if (input.status === 'ARCHIVED' && existing.status !== 'ARCHIVED') {
    if ((await repo.activeStudentCount(auth.school.id, id)) > 0) {
      throw invalidState('Archive is blocked while the class has active students.');
    }
  }
  try {
    const updated = await repo.updateClass(db, auth.school.id, id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.level !== undefined ? { level: input.level } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw notFound('Class not found.');

    return toClass(updated);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('A class with that name or level already exists.');
    throw error;
  }
}

export async function listClassSubjects(
  auth: AuthContext,
  classId: string,
  academicYearId: string,
) {
  await requireClass(auth.school.id, classId);
  await requireYear(auth.school.id, academicYearId);
  return (await repo.listClassSubjects(auth.school.id, classId, academicYearId)).map(
    toClassSubject,
  );
}

export async function createClassSubject(
  auth: AuthContext,
  classId: string,
  input: CreateClassSubjectInput,
  meta: RequestMeta,
) {
  const [year, schoolClass, subject] = await Promise.all([
    requireYear(auth.school.id, input.academicYearId),
    requireClass(auth.school.id, classId),
    requireSubject(auth.school.id, input.subjectId),
  ]);
  if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (schoolClass.status !== 'ACTIVE') throw invalidState('Archived classes cannot be changed.');
  if (subject.status !== 'ACTIVE') throw invalidState('Archived subjects cannot be added.');
  const isOptional = input.isOptional ?? false;
  if (!isOptional && input.countInAggregate === false) {
    throw validationError('Only optional subjects can be excluded from the aggregate.');
  }
  if (await repo.findClassSubjectPair(auth.school.id, year.id, classId, subject.id)) {
    throw duplicate('That subject is already in the class curriculum.');
  }

  try {
    const row = await repo.insertClassSubject(db, {
      schoolId: auth.school.id,
      academicYearId: year.id,
      classId,
      subjectId: subject.id,
      isOptional,
      countInAggregate: isOptional ? (input.countInAggregate ?? true) : true,
      displayOrder: input.displayOrder ?? 0,
      createdBy: auth.user.id,
    });

    return toClassSubject({
      id: row.id,
      academicYearId: row.academicYearId,
      classId: row.classId,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      subjectStatus: subject.status,
      isOptional: row.isOptional,
      countInAggregate: row.countInAggregate,
      displayOrder: row.displayOrder,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('That subject is already in the class curriculum.');
    throw error;
  }
}

/**
 * Applies a full curriculum selection in one transaction. The client previously
 * issued one request per added, changed and removed subject; this turns a class
 * with 12 subjects into a single round-trip.
 */
export async function saveClassSubjects(
  auth: AuthContext,
  classId: string,
  input: z.infer<typeof saveClassSubjectsBodySchema>,
  meta: RequestMeta,
) {
  const [year, schoolClass, existingRows] = await Promise.all([
    requireYear(auth.school.id, input.academicYearId),
    requireClass(auth.school.id, classId),
    repo.listClassSubjectEntities(db, auth.school.id, classId, input.academicYearId),
  ]);
  if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (schoolClass.status !== 'ACTIVE') throw invalidState('Archived classes cannot be changed.');

  const desired = new Map<
    string,
    { subjectId: string; isOptional: boolean; countInAggregate: boolean; displayOrder: number }
  >();
  for (const item of input.subjects) {
    const isOptional = item.isOptional ?? false;
    if (!isOptional && item.countInAggregate === false) {
      throw validationError('Only optional subjects can be excluded from the aggregate.');
    }
    desired.set(item.subjectId, {
      subjectId: item.subjectId,
      isOptional,
      countInAggregate: isOptional ? (item.countInAggregate ?? true) : true,
      displayOrder: item.displayOrder ?? 0,
    });
  }

  if (desired.size > 0) {
    const subjectRows = await db
      .select({ id: subjects.id, status: subjects.status })
      .from(subjects)
      .where(
        and(eq(subjects.schoolId, auth.school.id), inArray(subjects.id, [...desired.keys()])),
      );
    const byId = new Map(subjectRows.map((row) => [row.id, row]));
    for (const subjectId of desired.keys()) {
      const subject = byId.get(subjectId);
      if (!subject) throw notFound('Subject not found.');
      if (subject.status !== 'ACTIVE') {
        throw invalidState('Archived subjects cannot be added.');
      }
    }
  }

  const existingBySubject = new Map(existingRows.map((row) => [row.subjectId, row]));
  const toInsert = [...desired.values()].filter((item) => !existingBySubject.has(item.subjectId));
  const toUpdate = [...desired.values()].filter((item) => {
    const existing = existingBySubject.get(item.subjectId);
    return (
      existing &&
      (existing.isOptional !== item.isOptional ||
        existing.countInAggregate !== item.countInAggregate ||
        existing.displayOrder !== item.displayOrder)
    );
  });
  const toRemove = existingRows.filter((row) => !desired.has(row.subjectId));

  await db.transaction(async (tx) => {
    if (toInsert.length > 0) {
      await repo.insertClassSubjectsBatch(
        tx,
        toInsert.map((item) => ({
          schoolId: auth.school.id,
          academicYearId: year.id,
          classId,
          subjectId: item.subjectId,
          isOptional: item.isOptional,
          countInAggregate: item.countInAggregate,
          displayOrder: item.displayOrder,
          createdBy: auth.user.id,
        })),
      );
    }
    if (toUpdate.length > 0) {
      await repo.updateClassSubjectsBatch(
        tx,
        auth.school.id,
        toUpdate.map((item) => {
          const existing = existingBySubject.get(item.subjectId)!;
          return {
            id: existing.id,
            isOptional: item.isOptional,
            countInAggregate: item.countInAggregate,
            displayOrder: item.displayOrder,
          };
        }),
      );
      const aggregateChanges = toUpdate.filter((item) => {
        const existing = existingBySubject.get(item.subjectId)!;
        return existing.countInAggregate !== item.countInAggregate;
      });
      await repo.syncExamSubjectCountInAggregateBatch(
        tx,
        auth.school.id,
        aggregateChanges.map((item) => {
          const existing = existingBySubject.get(item.subjectId)!;
          return {
            academicYearId: existing.academicYearId,
            classId: existing.classId,
            subjectId: existing.subjectId,
            countInAggregate: item.countInAggregate,
          };
        }),
      );
    }
    if (toRemove.length > 0) {
      const removedSubjectIds = toRemove.map((row) => row.subjectId);
      const examConfigIds = await repo.listExamSubjectConfigIds(
        tx,
        auth.school.id,
        year.id,
        classId,
        removedSubjectIds,
      );
      // A removed subject loses every trace of its marks, drafts and exam
      // setup. The confirmation dialog in the UI warns that this is permanent.
      await deleteSubjectConfigTrees(tx, auth.school.id, examConfigIds);
      await repo.deleteStudentRegistrationsForClassSubjects(
        tx,
        auth.school.id,
        year.id,
        classId,
        removedSubjectIds,
      );
      await repo.deleteTeacherAssignmentsForClassSubjects(
        tx,
        auth.school.id,
        year.id,
        classId,
        removedSubjectIds,
      );
      await repo.deleteClassSubjectsByIds(
        tx,
        auth.school.id,
        toRemove.map((row) => row.id),
      );
    }
  });

  return (await repo.listClassSubjects(auth.school.id, classId, input.academicYearId)).map(
    toClassSubject,
  );
}

export async function updateClassSubject(
  auth: AuthContext,
  id: string,
  input: UpdateClassSubjectInput,
  meta: RequestMeta,
) {
  const existing = await repo.findClassSubject(auth.school.id, id);
  if (!existing) throw notFound('Class subject not found.');
  const nextIsOptional = input.isOptional ?? existing.isOptional;
  if (input.countInAggregate === false && !nextIsOptional) {
    throw validationError('Only optional subjects can be excluded from the aggregate.');
  }
  const values = {
    ...(input.isOptional !== undefined ? { isOptional: input.isOptional } : {}),
    ...(input.countInAggregate !== undefined || input.isOptional === false
      ? { countInAggregate: nextIsOptional ? (input.countInAggregate ?? true) : true }
      : {}),
    ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
  };
  const updated = await db.transaction(async (tx) => {
    const row = await repo.updateClassSubject(tx, auth.school.id, id, values);
    if (!row) throw notFound('Class subject not found.');
    if (values.countInAggregate !== undefined && values.countInAggregate !== existing.countInAggregate) {
      await repo.syncExamSubjectCountInAggregate(
        tx,
        auth.school.id,
        existing.academicYearId,
        existing.classId,
        existing.subjectId,
        values.countInAggregate,
      );
    }
    return row;
  });

  const [subject] = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.schoolId, auth.school.id), eq(subjects.id, updated.subjectId)))
    .limit(1);
  if (!subject) throw notFound('Subject not found.');
  return toClassSubject({
    id: updated.id,
    academicYearId: updated.academicYearId,
    classId: updated.classId,
    subjectId: updated.subjectId,
    subjectName: subject.name,
    subjectCode: subject.code,
    subjectStatus: subject.status,
    isOptional: updated.isOptional,
    countInAggregate: updated.countInAggregate,
    displayOrder: updated.displayOrder,
  });
}

export async function deleteClassSubject(
  auth: AuthContext,
  id: string,
  meta: RequestMeta,
) {
  const existing = await repo.findClassSubject(auth.school.id, id);
  if (!existing) throw notFound('Class subject not found.');
  await db.transaction(async (tx) => {
    const examConfigIds = await repo.listExamSubjectConfigIds(
      tx,
      auth.school.id,
      existing.academicYearId,
      existing.classId,
      [existing.subjectId],
    );
    await deleteSubjectConfigTrees(tx, auth.school.id, examConfigIds);
    await repo.deleteStudentRegistrationsForClassSubjects(
      tx,
      auth.school.id,
      existing.academicYearId,
      existing.classId,
      [existing.subjectId],
    );
    await repo.deleteTeacherAssignmentsForClassSubjects(
      tx,
      auth.school.id,
      existing.academicYearId,
      existing.classId,
      [existing.subjectId],
    );
    const deleted = await repo.deleteClassSubject(tx, auth.school.id, id);
    if (!deleted) throw notFound('Class subject not found.');
  });
}
