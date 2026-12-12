import { db } from '../../db/db.js';
import type { CoScholasticActivity } from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { duplicate, invalidState, notFound } from '../../shared/errors.js';
import { meta as pageMeta, parsePagination } from '../../shared/pagination.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './co-scholastic.repository.js';
import type {
  createClassCoScholasticActivityBodySchema,
  createCoScholasticActivityBodySchema,
  saveClassCoScholasticActivitiesBodySchema,
  saveStudentCoScholasticRecordsBodySchema,
  updateClassCoScholasticActivityBodySchema,
  updateCoScholasticActivityBodySchema,
} from './co-scholastic.schemas.js';
import type { z } from 'zod';

type CreateActivityInput = z.infer<typeof createCoScholasticActivityBodySchema>;
type UpdateActivityInput = z.infer<typeof updateCoScholasticActivityBodySchema>;
type CreateClassActivityInput = z.infer<typeof createClassCoScholasticActivityBodySchema>;
type UpdateClassActivityInput = z.infer<typeof updateClassCoScholasticActivityBodySchema>;
type SaveStudentRecordsInput = z.infer<typeof saveStudentCoScholasticRecordsBodySchema>;

function toActivity(row: CoScholasticActivity) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeClassActivity(row: repo.ClassActivityRow) {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    classId: row.classId,
    activityId: row.activityId,
    activityName: row.activityName,
    activityCode: row.activityCode,
    activityStatus: row.activityStatus,
    displayOrder: row.displayOrder,
  };
}

async function requireActivity(schoolId: string, id: string): Promise<CoScholasticActivity> {
  const row = await repo.findActivity(schoolId, id);
  if (!row) throw notFound('Co-curricular activity not found.');
  return row;
}

async function requireYear(schoolId: string, id: string) {
  const row = await repo.findAcademicYear(schoolId, id);
  if (!row) throw notFound('Academic year not found.');
  return row;
}

async function requireClass(schoolId: string, id: string) {
  const row = await repo.findClass(schoolId, id);
  if (!row) throw notFound('Class not found.');
  return row;
}

async function requireClassActivity(schoolId: string, id: string): Promise<repo.ClassActivityRow> {
  const row = await repo.findClassActivity(schoolId, id);
  if (!row) throw notFound('Class activity not found.');
  if (!row.activityId) throw notFound('Co-curricular activity not found.');
  const activity = await repo.findActivity(schoolId, row.activityId);
  if (!activity) throw notFound('Co-curricular activity not found.');
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    classId: row.classId,
    activityId: activity.id,
    activityName: activity.name,
    activityCode: activity.code,
    activityStatus: activity.status,
    displayOrder: row.displayOrder,
  };
}

export async function listActivities(
  auth: AuthContext,
  query: { q?: string; status?: 'ACTIVE' | 'ARCHIVED'; page?: number; pageSize?: number },
) {
  const pagination = parsePagination(query);
  const result = await repo.listActivities(auth.school.id, {
    q: query.q,
    status: query.status,
    offset: pagination.offset,
    limit: pagination.limit,
  });
  return {
    rows: result.rows.map(toActivity),
    meta: pageMeta(pagination.page, pagination.pageSize, result.total),
  };
}

export async function getActivity(auth: AuthContext, id: string) {
  return toActivity(await requireActivity(auth.school.id, id));
}

export async function createActivity(
  auth: AuthContext,
  input: CreateActivityInput,
  meta: RequestMeta,
) {
  try {
    const row = await repo.insertActivity(db, {
      schoolId: auth.school.id,
      name: input.name,
      code: input.code,
      status: input.status ?? 'ACTIVE',
      createdBy: auth.user.id,
    });

    return toActivity(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A co-curricular activity with that code or name already exists.');
    }
    throw error;
  }
}

export async function updateActivity(
  auth: AuthContext,
  id: string,
  input: UpdateActivityInput,
  meta: RequestMeta,
) {
  const existing = await requireActivity(auth.school.id, id);
  if (input.status === 'ARCHIVED' && existing.status !== 'ARCHIVED') {
    const usage = await repo.activeActivityUsageCount(auth.school.id, id);
    if (usage > 0) {
      throw invalidState(
        'Remove this activity from active class assignments before archiving it.',
      );
    }
  }
  try {
    const updated = await repo.updateActivity(db, auth.school.id, id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw notFound('Co-curricular activity not found.');

    return toActivity(updated);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A co-curricular activity with that code or name already exists.');
    }
    throw error;
  }
}

export async function listClassActivities(
  auth: AuthContext,
  classId: string,
  academicYearId: string,
) {
  await requireClass(auth.school.id, classId);
  await requireYear(auth.school.id, academicYearId);
  return (await repo.listClassActivities(auth.school.id, classId, academicYearId)).map(
    serializeClassActivity,
  );
}

export async function createClassActivity(
  auth: AuthContext,
  classId: string,
  input: CreateClassActivityInput,
  meta: RequestMeta,
) {
  const [year, schoolClass, activity] = await Promise.all([
    requireYear(auth.school.id, input.academicYearId),
    requireClass(auth.school.id, classId),
    requireActivity(auth.school.id, input.activityId),
  ]);
  if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (schoolClass.status !== 'ACTIVE') throw invalidState('Archived classes cannot be changed.');
  if (activity.status !== 'ACTIVE') throw invalidState('Archived activities cannot be added.');
  if (
    await repo.findClassActivityPair(auth.school.id, year.id, classId, activity.id)
  ) {
    throw duplicate('That activity is already assigned to this class.');
  }

  try {
    const row = await repo.insertClassActivity(db, {
      schoolId: auth.school.id,
      academicYearId: year.id,
      classId,
      activityId: activity.id,
      displayOrder: input.displayOrder ?? 0,
      createdBy: auth.user.id,
    });
    const serialized = serializeClassActivity({
      id: row.id,
      academicYearId: row.academicYearId,
      classId: row.classId,
      activityId: activity.id,
      activityName: activity.name,
      activityCode: activity.code,
      activityStatus: activity.status,
      displayOrder: row.displayOrder,
    });

    return serialized;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('That activity is already assigned to this class.');
    }
    throw error;
  }
}

/** Applies the full class activity selection in one transaction. */
export async function saveClassActivities(
  auth: AuthContext,
  classId: string,
  input: z.infer<typeof saveClassCoScholasticActivitiesBodySchema>,
  meta: RequestMeta,
) {
  const [year, schoolClass, existingRows] = await Promise.all([
    requireYear(auth.school.id, input.academicYearId),
    requireClass(auth.school.id, classId),
    repo.listClassActivityEntities(db, auth.school.id, classId, input.academicYearId),
  ]);
  if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (schoolClass.status !== 'ACTIVE') throw invalidState('Archived classes cannot be changed.');

  const desired = new Map<string, number>();
  input.activities.forEach((item, index) => {
    if (!desired.has(item.activityId)) desired.set(item.activityId, item.displayOrder ?? index);
  });

  if (desired.size > 0) {
    const activities = await repo.findActivitiesByIds(auth.school.id, [...desired.keys()]);
    const byId = new Map(activities.map((row) => [row.id, row]));
    for (const activityId of desired.keys()) {
      const activity = byId.get(activityId);
      if (!activity) throw notFound('Co-curricular activity not found.');
      if (activity.status !== 'ACTIVE') throw invalidState('Archived activities cannot be added.');
    }
  }

  const existingByActivity = new Map(existingRows.map((row) => [row.activityId, row]));
  const toInsert = [...desired.entries()].filter(
    ([activityId]) => !existingByActivity.has(activityId),
  );
  const toUpdate = [...desired.entries()].filter(([activityId, displayOrder]) => {
    const existing = existingByActivity.get(activityId);
    return existing && existing.displayOrder !== displayOrder;
  });
  const toRemove = existingRows.filter((row) => !desired.has(row.activityId));

  await db.transaction(async (tx) => {
    if (toInsert.length > 0) {
      await repo.insertClassActivitiesBatch(
        tx,
        toInsert.map(([activityId, displayOrder]) => ({
          schoolId: auth.school.id,
          academicYearId: year.id,
          classId,
          activityId,
          displayOrder,
          createdBy: auth.user.id,
        })),
      );
    }
    if (toUpdate.length > 0) {
      await repo.updateClassActivityDisplayOrders(
        tx,
        auth.school.id,
        toUpdate.map(([activityId, displayOrder]) => ({
          id: existingByActivity.get(activityId)!.id,
          displayOrder,
        })),
      );
    }
    if (toRemove.length > 0) {
      await repo.deleteClassActivitiesByIds(
        tx,
        auth.school.id,
        toRemove.map((row) => row.id),
      );
    }
  });

  return (await repo.listClassActivities(auth.school.id, classId, input.academicYearId)).map(
    serializeClassActivity,
  );
}

export async function updateClassActivity(
  auth: AuthContext,
  id: string,
  input: UpdateClassActivityInput,
  meta: RequestMeta,
) {
  const existing = await requireClassActivity(auth.school.id, id);
  const updated = await repo.updateClassActivity(db, auth.school.id, id, {
    ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
  });
  if (!updated) throw notFound('Class activity not found.');
  const serialized = serializeClassActivity({
    id: updated.id,
    academicYearId: updated.academicYearId,
    classId: updated.classId,
    activityId: existing.activityId,
    activityName: existing.activityName,
    activityCode: existing.activityCode,
    activityStatus: existing.activityStatus,
    displayOrder: updated.displayOrder,
  });

  return serialized;
}

export async function deleteClassActivity(
  auth: AuthContext,
  id: string,
  meta: RequestMeta,
) {
  const existing = await requireClassActivity(auth.school.id, id);
  const deleted = await repo.deleteClassActivity(db, auth.school.id, id);
  if (!deleted) throw notFound('Class activity not found.');

}

/* ── Per-student co-curricular records ── */

export async function listStudentRecords(
  auth: AuthContext,
  classId: string,
  academicYearId: string,
) {
  await requireYear(auth.school.id, academicYearId);
  await requireClass(auth.school.id, classId);
  const rows = await repo.listStudentRecords(auth.school.id, academicYearId, classId);
  return rows.map((row) => ({
    id: row.id,
    studentId: row.studentId,
    studentName: row.studentName,
    rollNumber: row.rollNumber,
    activityId: row.activityId,
    activityName: row.activityName,
    grade: row.grade,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function saveStudentRecords(
  auth: AuthContext,
  classId: string,
  input: SaveStudentRecordsInput,
  meta: RequestMeta,
) {
  const year = await requireYear(auth.school.id, input.academicYearId);
  const schoolClass = await requireClass(auth.school.id, classId);
  if (year.status === 'CLOSED') throw invalidState('The academic year is closed.');
  if (schoolClass.status !== 'ACTIVE') throw invalidState('The class is archived.');

  const [classActivities, students, existing] = await Promise.all([
    repo.listClassActivities(auth.school.id, classId, input.academicYearId),
    repo.listStudentsForRecords(auth.school.id, input.academicYearId, classId),
    repo.listStudentRecords(auth.school.id, input.academicYearId, classId),
  ]);

  const activityById = new Map(classActivities.map((activity) => [activity.activityId, activity]));
  const byRoll = new Map(
    students
      .filter((student) => student.rollNumber)
      .map((student) => [student.rollNumber!, student]),
  );
  const byName = new Map<string, typeof students>();
  for (const student of students) {
    const key = student.fullName.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), student]);
  }
  const existingKeys = new Set(
    existing.map((row) => `${row.studentId}:${row.activityId}`),
  );

  const errors: Array<{ row: number; column: string | null; message: string }> = [];
  const values: Array<Parameters<typeof repo.upsertStudentRecord>[1]> = [];
  const seen = new Set<string>();

  input.rows.forEach((row, index) => {
    const rowNumber = row.sourceRow ?? index + 1;
    const roll = row.rollNumber?.trim() || '';
    const name = row.studentName.trim().toLowerCase();
    let student: (typeof students)[number] | undefined;

    if (roll) {
      student = byRoll.get(roll);
      if (!student) {
        errors.push({
          row: rowNumber,
          column: 'rollNumber',
          message: `No active student with roll number "${roll}" in this class.`,
        });
        return;
      }
      if (student.fullName.trim().toLowerCase() !== name) {
        errors.push({
          row: rowNumber,
          column: 'studentName',
          message: `Roll number "${roll}" belongs to ${student.fullName}.`,
        });
        return;
      }
    } else {
      const candidates = byName.get(name) ?? [];
      if (candidates.length !== 1) {
        errors.push({
          row: rowNumber,
          column: 'studentName',
          message:
            candidates.length > 1
              ? 'Student name is ambiguous. Add a roll number.'
              : `No active student named "${row.studentName}" in this class.`,
        });
        return;
      }
      student = candidates[0];
    }

    row.grades.forEach((grade, gradeIndex) => {
      const activity = activityById.get(grade.activityId);
      if (!activity) {
        errors.push({
          row: rowNumber,
          column: `grades[${gradeIndex}].activityId`,
          message: 'This activity is not assigned to the selected class and year.',
        });
        return;
      }
      const key = `${student!.id}:${activity.activityId}`;
      if (seen.has(key)) {
        errors.push({
          row: rowNumber,
          column: `grades[${gradeIndex}].activityId`,
          message: `Duplicate grade for ${activity.activityName}.`,
        });
        return;
      }
      seen.add(key);
      values.push({
        schoolId: auth.school.id,
        academicYearId: input.academicYearId,
        classId,
        studentId: student!.id,
        activityId: activity.activityId,
        grade: grade.grade,
        createdBy: auth.user.id,
        updatedAt: new Date(),
      });
    });
  });

  if (values.length > 0) {
    // One multi-row upsert instead of one round-trip per imported grade.
    await repo.upsertStudentRecords(db, values);
  }

  const created = values.filter(
    (value) => !existingKeys.has(`${value.studentId}:${value.activityId}`),
  ).length;


  return { created, updated: values.length - created, total: input.rows.length, errors };
}
