import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/db.js';
import { academicYears, classes, type NewStudent, type Student } from '../../db/schema/index.js';
import {
  addDuplicateErrors,
  dataOf,
  parseRowsWithSchema,
  rejectOnRowErrors,
  type BulkImportResult,
  type ImportRowError,
} from '../../shared/bulk-import.js';
import {
  deleteImageFromCloudinary,
  uploadStudentPhotoToCloudinary,
} from '../../shared/cloudinary.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../shared/database.js';
import {
  duplicate,
  forbidden,
  invalidState,
  isAppError,
  notFound,
  validationError,
} from '../../shared/errors.js';
import { meta as pageMeta, parsePagination } from '../../shared/pagination.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './students.repository.js';
import {
  studentImportRowSchema,
  type StudentImportBody,
  type bulkStudentPhotoBodySchema,
  type createStudentBodySchema,
  type deactivateStudentBodySchema,
  type deleteStudentBodySchema,
  type reactivateStudentBodySchema,
  type updateStudentBodySchema,
  type updateStudentSubjectsBatchBodySchema,
  type updateStudentSubjectsBodySchema,
  type uploadStudentPhotoBodySchema,
} from './students.schemas.js';
import type { z } from 'zod';

type CreateStudentInput = z.infer<typeof createStudentBodySchema>;
type UpdateStudentInput = z.infer<typeof updateStudentBodySchema>;
type UpdateStudentSubjectsInput = z.infer<typeof updateStudentSubjectsBodySchema>;
type DeactivateStudentInput = z.infer<typeof deactivateStudentBodySchema>;
type DeleteStudentInput = z.infer<typeof deleteStudentBodySchema>;
type UploadStudentPhotoInput = z.infer<typeof uploadStudentPhotoBodySchema>;
type BulkStudentPhotoInput = z.infer<typeof bulkStudentPhotoBodySchema>;

function listItem(row: repo.StudentListRow, hideSensitive: boolean) {
  return {
    id: row.student.id,
    fullName: row.student.fullName,
    dateOfBirth: hideSensitive ? null : row.student.dateOfBirth,
    gender: hideSensitive ? null : row.student.gender,
    guardianName: hideSensitive ? null : row.student.guardianName,
    guardianMobile: hideSensitive ? null : row.student.guardianMobile,
    email: hideSensitive ? null : row.student.email,
    address: hideSensitive ? null : row.student.address,
    status: row.student.status,
    academicYearId: row.student.academicYearId,
    classId: row.student.classId,
    className: row.className,
    rollNumber: row.student.rollNumber,
    photoUrl: hideSensitive ? null : row.student.photoUrl,
  };
}

async function requireStudent(schoolId: string, id: string): Promise<Student> {
  const row = await repo.findStudent(schoolId, id);
  if (!row) throw notFound('Student not found.');
  return row;
}

async function findYear(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .limit(1);
  if (!row) throw notFound('Academic year not found.');
  return row;
}

async function findClass(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, id)))
    .limit(1);
  if (!row) throw notFound('Class not found.');
  return row;
}

async function validatePlacement(
  schoolId: string,
  placement: { academicYearId: string; classId: string },
) {
  const [year, schoolClass] = await Promise.all([
    findYear(schoolId, placement.academicYearId),
    findClass(schoolId, placement.classId),
  ]);
  if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (schoolClass.status !== 'ACTIVE') {
    throw invalidState('Archived classes cannot receive students.');
  }
  return { year, schoolClass };
}

async function buildDetail(auth: AuthContext, student: Student, hideSensitive: boolean) {
  const row = await repo.findStudentWithClass(auth.school.id, student.id);
  if (!row) throw notFound('Student not found.');
  return {
    ...listItem(row, hideSensitive),
    deactivatedAt: hideSensitive ? null : student.deactivatedAt?.toISOString() ?? null,
    deactivationReason: hideSensitive ? null : student.deactivationReason,
    createdAt: student.createdAt.toISOString(),
    updatedAt: student.updatedAt.toISOString(),
  };
}

export async function listStudents(
  auth: AuthContext,
  query: z.infer<typeof import('./students.schemas.js').studentListQuerySchema>,
) {
  // Rosters are fetched whole by the client, so allow larger pages here than
  // the global 100-row cap used by other list endpoints.
  const pagination = parsePagination(query, 500);
  const assigned =
    auth.user.role === 'TEACHER'
      ? await repo.listAssignedClassIds(auth.school.id, auth.user.id)
      : undefined;
  if (assigned && assigned.length === 0) {
    return {
      rows: [],
      meta: pageMeta(pagination.page, pagination.pageSize, 0),
    };
  }
  const result = await repo.listStudents(auth.school.id, {
    q: query.q,
    academicYearId: query.academicYearId,
    classId: query.classId,
    status: query.status,
    sort: query.sort ?? 'rollNumber',
    offset: pagination.offset,
    limit: pagination.limit,
    assignedClassIds: assigned,
  });
  return {
    rows: result.rows.map((row) => listItem(row, auth.user.role === 'TEACHER')),
    meta: pageMeta(pagination.page, pagination.pageSize, result.total),
  };
}

export async function getStudent(auth: AuthContext, id: string) {
  const student = await requireStudent(auth.school.id, id);
  const isTeacher = auth.user.role === 'TEACHER';
  if (isTeacher) {
    const allowed = await repo.teacherCanReadStudent(auth.school.id, auth.user.id, id);
    if (!allowed) throw forbidden('You can only read students in your assigned classes.');
  }
  return buildDetail(auth, student, isTeacher);
}

export async function createStudent(
  auth: AuthContext,
  input: CreateStudentInput,
  meta: RequestMeta,
) {
  const clean = (value: string | null | undefined) =>
    value === undefined || value === '' ? null : value;

  if (input.placement) {
    await validatePlacement(auth.school.id, input.placement);
  }

  try {
    const student = await db.transaction(async (tx) => {
      if (
        input.placement?.rollNumber &&
        (await repo.rollTaken(
          tx,
          auth.school.id,
          input.placement.academicYearId,
          input.placement.classId,
          input.placement.rollNumber,
        ))
      ) {
        throw duplicate('That roll number is already in use for this class and year.', [
          { path: 'placement.rollNumber', message: 'Roll number conflict.' },
        ]);
      }
      const created = await repo.insertStudent(tx, {
        schoolId: auth.school.id,
        fullName: input.fullName,
        dateOfBirth: input.dateOfBirth,
        gender: input.gender,
        guardianName: input.guardianName,
        guardianMobile: clean(input.guardianMobile),
        email: clean(input.email),
        address: clean(input.address),
        academicYearId: input.placement?.academicYearId ?? null,
        classId: input.placement?.classId ?? null,
        rollNumber: input.placement?.rollNumber ?? null,
        status: 'ACTIVE',
        createdBy: auth.user.id,
      });

      return created;
    });
    return buildDetail(auth, student, false);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('That roll number is already in use.');
    }
    throw error;
  }
}

export async function updateStudent(
  auth: AuthContext,
  id: string,
  input: UpdateStudentInput,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, id);
  const sensitiveChange =
    input.dateOfBirth !== undefined && input.dateOfBirth !== existing.dateOfBirth;
  if (sensitiveChange && (await repo.countStudentMarks(auth.school.id, id)) > 0) {
    if (!input.reason) {
      throw validationError(
        'A reason is required when correcting date of birth after marks exist.',
      );
    }
  }
  if (input.placement) {
    await validatePlacement(auth.school.id, input.placement);
  }
  const clean = (value: string | null | undefined) =>
    value === undefined ? undefined : value === '' ? null : value;
  try {
    const updated = await db.transaction(async (tx) => {
      if (
        input.placement?.rollNumber &&
        (await repo.rollTaken(
          tx,
          auth.school.id,
          input.placement.academicYearId,
          input.placement.classId,
          input.placement.rollNumber,
          id,
        ))
      ) {
        throw duplicate('That roll number is already in use for this class and year.', [
          { path: 'placement.rollNumber', message: 'Roll number conflict.' },
        ]);
      }
      const row = await repo.updateStudent(tx, auth.school.id, id, {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.dateOfBirth !== undefined ? { dateOfBirth: input.dateOfBirth } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
        ...(input.guardianName !== undefined ? { guardianName: input.guardianName } : {}),
        ...(input.guardianMobile !== undefined
          ? { guardianMobile: clean(input.guardianMobile) }
          : {}),
        ...(input.email !== undefined ? { email: clean(input.email) } : {}),
        ...(input.address !== undefined ? { address: clean(input.address) } : {}),
        ...(input.placement === null
          ? { academicYearId: null, classId: null, rollNumber: null }
          : input.placement
            ? {
                academicYearId: input.placement.academicYearId,
                classId: input.placement.classId,
                rollNumber: input.placement.rollNumber ?? null,
              }
            : {}),
        updatedAt: new Date(),
      });
      if (!row) throw notFound('Student not found.');

      return row;
    });
    return buildDetail(auth, updated, false);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('That roll number is already in use.');
    }
    throw error;
  }
}

async function subjectView(auth: AuthContext, studentId: string) {
  const student = await requireStudent(auth.school.id, studentId);
  if (!student.academicYearId || !student.classId) {
    throw invalidState('Assign the student to a class before managing optional subjects.');
  }
  const [year, schoolClass] = await Promise.all([
    findYear(auth.school.id, student.academicYearId),
    findClass(auth.school.id, student.classId),
  ]);
  const [registrations, options] = await Promise.all([
    repo.listRegistrations(auth.school.id, student.id, student.academicYearId, student.classId),
    repo.listClassSubjectOptions(auth.school.id, student.academicYearId, student.classId),
  ]);
  return { student, year, schoolClass, registrations, options };
}

export async function getStudentSubjects(auth: AuthContext, studentId: string) {
  const view = await subjectView(auth, studentId);
  return {
    registrations: view.registrations,
    subjects: view.options.map((row) => ({
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      subjectCode: row.subjectCode,
      isOptional: row.isOptional,
      displayOrder: row.displayOrder,
    })),
  };
}

export async function listClassOptionalSubjects(
  auth: AuthContext,
  input: { academicYearId: string; classId: string },
) {
  const [year, schoolClass] = await Promise.all([
    findYear(auth.school.id, input.academicYearId),
    findClass(auth.school.id, input.classId),
  ]);
  const [options, registrations] = await Promise.all([
    repo.listClassSubjectOptions(auth.school.id, year.id, schoolClass.id),
    repo.listRegistrationsForClass(auth.school.id, year.id, schoolClass.id),
  ]);
  return {
    subjects: options.map((row) => ({
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      subjectCode: row.subjectCode,
      isOptional: row.isOptional,
      displayOrder: row.displayOrder,
    })),
    registrations: registrations.map((row) => ({
      studentId: row.studentId,
      subjectId: row.subjectId,
      status: row.status,
    })),
  };
}

export async function updateStudentSubjects(
  auth: AuthContext,
  studentId: string,
  input: UpdateStudentSubjectsInput,
  meta: RequestMeta,
) {
  const view = await subjectView(auth, studentId);
  if (view.year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  if (view.student.status !== 'ACTIVE') {
    throw invalidState('Only active students can change optional subjects.');
  }
  const optional = new Set(
    view.options.filter((row) => row.isOptional).map((row) => row.subjectId),
  );
  if (optional.size > 0 && input.subjectIds.length === 0) {
    throw validationError('Select at least one optional subject.');
  }
  for (const subjectId of input.subjectIds) {
    if (!optional.has(subjectId)) {
      throw invalidState('Every selected subject must be optional for this class and year.');
    }
  }
  const uniqueIds = [...new Set(input.subjectIds)];
  await db.transaction(async (tx) => {
    if (uniqueIds.length > 0) {
      await repo.upsertRegistrationsBatch(
        tx,
        uniqueIds.map((subjectId) => ({
          schoolId: auth.school.id,
          studentId: view.student.id,
          academicYearId: view.student.academicYearId!,
          classId: view.student.classId!,
          subjectId,
          status: 'ACTIVE',
          registeredOn: new Date().toISOString().slice(0, 10),
          createdBy: auth.user.id,
        })),
      );
    }
    await repo.dropRegistrations(
      tx,
      auth.school.id,
      view.student.id,
      view.student.academicYearId!,
      view.student.classId!,
      uniqueIds,
    );

  });
  return getStudentSubjects(auth, studentId);
}

/**
 * Applies optional-subject selections for many students at once. The client
 * previously issued one PUT per student (with concurrency limiting); this is a
 * single request and a single transaction.
 */
export async function updateStudentSubjectsBatch(
  auth: AuthContext,
  input: z.infer<typeof updateStudentSubjectsBatchBodySchema>,
  meta: RequestMeta,
) {
  const byStudent = new Map<string, string[]>();
  for (const update of input.updates) {
    byStudent.set(update.studentId, [...new Set(update.subjectIds)]);
  }
  const studentIds = [...byStudent.keys()];
  const studentRows = await repo.findStudentsByIds(auth.school.id, studentIds);
  const studentById = new Map(studentRows.map((row) => [row.id, row]));

  const pairs = new Map<string, { academicYearId: string; classId: string }>();
  for (const studentId of studentIds) {
    const student = studentById.get(studentId);
    if (!student) throw notFound('Student not found.');
    if (student.status !== 'ACTIVE') {
      throw invalidState('Only active students can change optional subjects.');
    }
    if (!student.academicYearId || !student.classId) {
      throw invalidState('Assign the student to a class before managing optional subjects.');
    }
    pairs.set(`${student.academicYearId}:${student.classId}`, {
      academicYearId: student.academicYearId,
      classId: student.classId,
    });
  }

  const yearIds = [...new Set([...pairs.values()].map((pair) => pair.academicYearId))];
  const classIds = [...new Set([...pairs.values()].map((pair) => pair.classId))];
  const [yearRows, classRows] = await Promise.all([
    db
      .select()
      .from(academicYears)
      .where(and(eq(academicYears.schoolId, auth.school.id), inArray(academicYears.id, yearIds))),
    db
      .select()
      .from(classes)
      .where(and(eq(classes.schoolId, auth.school.id), inArray(classes.id, classIds))),
  ]);
  const yearById = new Map(yearRows.map((row) => [row.id, row]));
  const classById = new Map(classRows.map((row) => [row.id, row]));
  for (const yearId of yearIds) {
    const year = yearById.get(yearId);
    if (!year) throw notFound('Academic year not found.');
    if (year.status === 'CLOSED') throw invalidState('Closed academic years are read-only.');
  }
  for (const classId of classIds) {
    if (!classById.has(classId)) throw notFound('Class not found.');
  }

  const optionLists = await Promise.all(
    [...pairs.entries()].map(async ([key, pair]) => {
      const options = await repo.listClassSubjectOptions(
        auth.school.id,
        pair.academicYearId,
        pair.classId,
      );
      return [key, options] as const;
    }),
  );
  const optionalByPair = new Map(
    optionLists.map(([key, options]) => [
      key,
      new Set(options.filter((option) => option.isOptional).map((option) => option.subjectId)),
    ]),
  );

  for (const [studentId, subjectIds] of byStudent) {
    const student = studentById.get(studentId)!;
    const optional = optionalByPair.get(`${student.academicYearId}:${student.classId}`)!;
    if (optional.size > 0 && subjectIds.length === 0) {
      throw validationError('Select at least one optional subject.');
    }
    for (const subjectId of subjectIds) {
      if (!optional.has(subjectId)) {
        throw invalidState('Every selected subject must be optional for this class and year.');
      }
    }
  }

  const registeredOn = new Date().toISOString().slice(0, 10);
  await db.transaction(async (tx) => {
    const values: Parameters<typeof repo.upsertRegistrationsBatch>[1] = [];
    for (const [studentId, subjectIds] of byStudent) {
      const student = studentById.get(studentId)!;
      for (const subjectId of subjectIds) {
        values.push({
          schoolId: auth.school.id,
          studentId,
          academicYearId: student.academicYearId!,
          classId: student.classId!,
          subjectId,
          status: 'ACTIVE',
          registeredOn,
          createdBy: auth.user.id,
        });
      }
    }
    await repo.upsertRegistrationsBatch(tx, values);
    await repo.dropRegistrationsBatch(
      tx,
      auth.school.id,
      [...byStudent.entries()].map(([studentId, subjectIds]) => {
        const student = studentById.get(studentId)!;
        return {
          studentId,
          academicYearId: student.academicYearId!,
          classId: student.classId!,
          keepSubjectIds: subjectIds,
        };
      }),
    );
  });

  return { updated: byStudent.size };
}

/**
 * Permanent removal of a student and every mutable row that references
 * them. Immutable published snapshots are deliberately not deletable, so a
 * student with published results is rejected before any rows are removed.
 */
export async function deleteStudent(
  auth: AuthContext,
  studentId: string,
  input: DeleteStudentInput,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, studentId);
  if (input.name.trim() !== existing.fullName) {
    throw validationError('The typed name does not match this student.', [
      { path: 'name', message: `Type ${existing.fullName} exactly to confirm.` },
    ]);
  }
  if ((await repo.countPublishedSnapshots(auth.school.id, studentId)) > 0) {
    throw invalidState(
      'This student has published results, which must be preserved. Remove the publication before deleting the student.',
      [{ path: 'name', message: 'Published results cannot be deleted.' }],
    );
  }

  try {
    await db.transaction(async (tx) => {
      // Marks rows can belong to verified/published marksheets; this transaction
      // is an explicit administrative deletion, so allow the dependent cleanup.
      await tx.execute(sql`select set_config('app.correction_mode', 'on', true)`);
      await repo.deleteStudentDependencies(tx, auth.school.id, studentId);
      const deleted = await repo.deleteStudentRow(tx, auth.school.id, studentId);
      if (!deleted) throw notFound('Student not found.');

    });
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw invalidState(
        'This student still has academic records attached. Remove those records before deleting.',
      );
    }
    throw error;
  }

  if (existing.photoPublicId) {
    await deleteImageFromCloudinary(existing.photoPublicId);
  }
  return { id: studentId };
}

export async function deactivateStudent(
  auth: AuthContext,
  studentId: string,
  input: DeactivateStudentInput,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, studentId);
  if (existing.status === 'INACTIVE') throw invalidState('The student is already inactive.');
  await db.transaction(async (tx) => {
    await repo.updateStudent(tx, auth.school.id, studentId, {
      status: 'INACTIVE',
      deactivatedAt: new Date(),
      deactivationReason: input.reason,
      updatedAt: new Date(),
    });

  });
  const updated = await requireStudent(auth.school.id, studentId);
  return buildDetail(auth, updated, false);
}

export async function reactivateStudent(
  auth: AuthContext,
  studentId: string,
  input: z.infer<typeof reactivateStudentBodySchema>,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, studentId);
  if (existing.status === 'ACTIVE') throw invalidState('The student is already active.');
  const updated = await repo.updateStudent(db, auth.school.id, studentId, {
    status: 'ACTIVE',
    deactivatedAt: null,
    deactivationReason: null,
    updatedAt: new Date(),
  });
  if (!updated) throw notFound('Student not found.');

  return buildDetail(auth, updated, false);
}

export async function uploadStudentPhoto(
  auth: AuthContext,
  studentId: string,
  input: UploadStudentPhotoInput,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, studentId);
  const asset = await uploadStudentPhotoToCloudinary(input.imageDataUrl, auth.school.id, studentId);
  const updated = await repo.updateStudent(db, auth.school.id, studentId, {
    photoUrl: asset.url,
    photoPublicId: asset.publicId,
    updatedAt: new Date(),
  });
  if (!updated) throw notFound('Student not found.');
  if (existing.photoPublicId && existing.photoPublicId !== asset.publicId) {
    await deleteImageFromCloudinary(existing.photoPublicId);
  }

  return buildDetail(auth, updated, false);
}

export async function removeStudentPhoto(
  auth: AuthContext,
  studentId: string,
  meta: RequestMeta,
) {
  const existing = await requireStudent(auth.school.id, studentId);
  const updated = await repo.updateStudent(db, auth.school.id, studentId, {
    photoUrl: null,
    photoPublicId: null,
    updatedAt: new Date(),
  });
  if (!updated) throw notFound('Student not found.');
  await deleteImageFromCloudinary(existing.photoPublicId);

  return buildDetail(auth, updated, false);
}

/** Upload in small batches so a 50-photo request stays well under proxy timeouts. */
const BULK_PHOTO_UPLOAD_CONCURRENCY = 5;

export async function uploadStudentPhotosBulk(
  auth: AuthContext,
  input: BulkStudentPhotoInput,
  meta: RequestMeta,
) {
  let updated = 0;
  const failed: Array<{ studentId: string; message: string }> = [];

  const uploadOne = async (photo: BulkStudentPhotoInput['photos'][number]) => {
    try {
      const student = await repo.findStudent(auth.school.id, photo.studentId);
      if (!student) return { studentId: photo.studentId, message: 'Student not found.' };

      const asset = await uploadStudentPhotoToCloudinary(
        photo.imageDataUrl,
        auth.school.id,
        photo.studentId,
      );
      const row = await repo.updateStudent(db, auth.school.id, photo.studentId, {
        photoUrl: asset.url,
        photoPublicId: asset.publicId,
        updatedAt: new Date(),
      });
      if (!row) return { studentId: photo.studentId, message: 'Student not found.' };

      if (student.photoPublicId && student.photoPublicId !== asset.publicId) {
        await deleteImageFromCloudinary(student.photoPublicId);
      }
      return null;
    } catch (error) {
      return {
        studentId: photo.studentId,
        message: isAppError(error) ? error.message : 'Upload failed. Please try again.',
      };
    }
  };

  for (let index = 0; index < input.photos.length; index += BULK_PHOTO_UPLOAD_CONCURRENCY) {
    const batch = input.photos.slice(index, index + BULK_PHOTO_UPLOAD_CONCURRENCY);
    const results = await Promise.all(batch.map(uploadOne));
    for (const result of results) {
      if (result) failed.push(result);
      else updated += 1;
    }
  }



  return { updated, failed };
}

/* ------------------------------------------------------------------ */
/* Spreadsheet import                                                   */
/* ------------------------------------------------------------------ */

/**
 * Validate every JSON row first, then apply the whole batch in one transaction.
 * A row whose roll number already exists in the target class/year updates that
 * student; the rest are inserted. Any row error rejects the batch without writes.
 */
export async function importStudents(
  auth: AuthContext,
  input: StudentImportBody,
  meta: RequestMeta,
): Promise<BulkImportResult> {
  const { year, schoolClass } = await validatePlacement(auth.user.schoolId, input);
  const parsed = parseRowsWithSchema(input.rows, studentImportRowSchema);
  const errors: ImportRowError[] = [...parsed.errors];

  addDuplicateErrors(
    parsed.rows,
    (row) => row.rollNumber,
    'rollNumber',
    'Roll number',
    dataOf,
    errors,
  );

  const existing = await repo.findStudentsByRollNumbers(
    auth.user.schoolId,
    year.id,
    schoolClass.id,
    parsed.rows.map((row) => row.rollNumber),
  );
  const existingByRoll = new Map(existing.map((row) => [row.rollNumber!, row]));

  for (const row of parsed.rows) {
    if (row.dateOfBirth <= '1900-01-01') {
      errors.push({
        row: dataOf(row),
        column: 'dateOfBirth',
        code: 'INVALID_DATE',
        message: 'Date of birth must be after 1900-01-01.',
      });
    }
  }

  rejectOnRowErrors(errors);

  const createRows = parsed.rows.filter((row) => !existingByRoll.has(row.rollNumber));
  const updateRows = parsed.rows.filter((row) => existingByRoll.has(row.rollNumber));
  const values: NewStudent[] = createRows.map((row) => ({
    schoolId: auth.user.schoolId,
    fullName: row.fullName,
    dateOfBirth: row.dateOfBirth,
    gender: row.gender,
    guardianName: row.guardianName,
    guardianMobile: row.guardianMobile ?? null,
    email: row.email ?? null,
    address: row.address ?? null,
    academicYearId: year.id,
    classId: schoolClass.id,
    rollNumber: row.rollNumber,
    status: 'ACTIVE',
    createdBy: auth.user.id,
  }));
  const updatedRows = updateRows.length;

  let importedRows: number;
  try {
    importedRows = await db.transaction(async (tx) => {
      const createdRows = values.length > 0 ? await repo.insertStudentsBatch(tx, values) : 0;

      await repo.bulkUpdateImportedStudents(
        tx,
        auth.user.schoolId,
        updateRows.map((row) => {
          const before = existingByRoll.get(row.rollNumber)!;
          return {
            studentId: before.id,
            fullName: row.fullName,
            dateOfBirth: row.dateOfBirth,
            gender: row.gender,
            guardianName: row.guardianName,
            guardianMobile: row.guardianMobile ?? null,
            email: row.email ?? null,
            address: row.address ?? null,
          };
        }),
      );

      return createdRows + updatedRows;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A roll number in this file is already in use for this class and year.');
    }
    throw error;
  }

  return {
    type: 'STUDENTS',
    totalRows: input.rows.length,
    importedRows,
    updatedRows,
    marksheetId: null,
    errors: [],
  };
}
