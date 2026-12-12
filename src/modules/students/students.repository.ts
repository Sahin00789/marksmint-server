import { and, asc, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { db, type DbExecutor, type Tx } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import {
  classSubjects,
  classes,
  publishedResultSnapshots,
  studentCoScholasticRecords,
  studentMarkComponentDrafts,
  studentMarkComponents,
  studentMarkDrafts,
  studentMarks,
  studentSubjectRegistrations,
  students,
  subjects,
  teacherSubjectAssignments,
  type NewStudent,
  type Student,
} from '../../db/schema/index.js';

export async function listAssignedClassIds(
  schoolId: string,
  teacherId: string,
): Promise<string[]> {
  const rows = await db
    .select({ classId: teacherSubjectAssignments.classId })
    .from(teacherSubjectAssignments)
    .where(
      and(
        eq(teacherSubjectAssignments.schoolId, schoolId),
        eq(teacherSubjectAssignments.teacherId, teacherId),
        eq(teacherSubjectAssignments.isActive, true),
      ),
    );
  return [...new Set(rows.map((row) => row.classId))];
}

export interface StudentListRow {
  student: Student;
  className: string | null;
}

export async function listStudents(
  schoolId: string,
  input: {
    q?: string;
    academicYearId?: string | null;
    classId?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    sort: 'name' | 'rollNumber' | 'createdAt';
    offset: number;
    limit: number;
    assignedClassIds?: string[];
  },
): Promise<{ rows: StudentListRow[]; total: number }> {
  const conditions = [eq(students.schoolId, schoolId)];
  if (input.status) conditions.push(eq(students.status, input.status));
  if (input.academicYearId) conditions.push(eq(students.academicYearId, input.academicYearId));
  if (input.classId) conditions.push(eq(students.classId, input.classId));
  if (input.assignedClassIds) {
    conditions.push(inArray(students.classId, input.assignedClassIds));
  }
  if (input.q) {
    const term = `%${input.q}%`;
    conditions.push(ilike(students.fullName, term));
  }

  const orderBy = (() => {
    if (input.sort === 'createdAt') return [desc(students.createdAt)];
    if (input.sort === 'rollNumber') {
      return orderByRollNumber(students.rollNumber, students.fullName);
    }
    return [asc(students.fullName)];
  })();

  const where = and(...conditions);
  const [rows, countRow] = await Promise.all([
    db
      .select({ student: students, className: classes.name })
      .from(students)
      .leftJoin(
        classes,
        and(eq(classes.id, students.classId), eq(classes.schoolId, schoolId)),
      )
      .where(where)
      .orderBy(...orderBy)
      .offset(input.offset)
      .limit(input.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(students).where(where),
  ]);
  return { rows, total: countRow[0]?.count ?? 0 };
}

export async function findStudentsByIds(
  schoolId: string,
  ids: string[],
): Promise<Student[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(students)
    .where(and(eq(students.schoolId, schoolId), inArray(students.id, ids)));
}

export async function findStudent(schoolId: string, id: string): Promise<Student | null> {
  const [row] = await db
    .select()
    .from(students)
    .where(and(eq(students.schoolId, schoolId), eq(students.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findStudentWithClass(
  schoolId: string,
  id: string,
): Promise<StudentListRow | null> {
  const [row] = await db
    .select({ student: students, className: classes.name })
    .from(students)
    .leftJoin(
      classes,
      and(eq(classes.id, students.classId), eq(classes.schoolId, schoolId)),
    )
    .where(and(eq(students.schoolId, schoolId), eq(students.id, id)))
    .limit(1);
  return row ?? null;
}

export async function insertStudent(
  executor: DbExecutor,
  values: typeof students.$inferInsert,
): Promise<Student> {
  const [row] = await executor.insert(students).values(values).returning();
  if (!row) throw new Error('Failed to create student');
  return row;
}

export async function updateStudent(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof students.$inferInsert>,
): Promise<Student | null> {
  const [row] = await executor
    .update(students)
    .set(values)
    .where(and(eq(students.schoolId, schoolId), eq(students.id, id)))
    .returning();
  return row ?? null;
}

export async function rollTaken(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  rollNumber: string,
  excludeStudentId?: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        eq(students.classId, classId),
        eq(students.rollNumber, rollNumber),
        ...(excludeStudentId ? [sql`${students.id} <> ${excludeStudentId}`] : []),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function countStudentMarks(schoolId: string, studentId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(studentMarks)
    .where(and(eq(studentMarks.schoolId, schoolId), eq(studentMarks.studentId, studentId)));
  const [draftRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(studentMarkDrafts)
    .where(and(eq(studentMarkDrafts.schoolId, schoolId), eq(studentMarkDrafts.studentId, studentId)));
  return (row?.count ?? 0) + (draftRow?.count ?? 0);
}

/** Published snapshots are immutable, so they block a permanent student delete. */
export async function countPublishedSnapshots(
  schoolId: string,
  studentId: string,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(publishedResultSnapshots)
    .where(
      and(
        eq(publishedResultSnapshots.schoolId, schoolId),
        eq(publishedResultSnapshots.studentId, studentId),
      ),
    );
  return row?.count ?? 0;
}

/** Removes only mutable rows that reference a student. Run inside a transaction. */
export async function deleteStudentDependencies(
  executor: DbExecutor,
  schoolId: string,
  studentId: string,
): Promise<void> {
  const marks = await executor
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .where(and(eq(studentMarks.schoolId, schoolId), eq(studentMarks.studentId, studentId)));
  const markIds = marks.map((row) => row.id);
  const draftMarks = await executor
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .where(and(eq(studentMarkDrafts.schoolId, schoolId), eq(studentMarkDrafts.studentId, studentId)));
  const draftMarkIds = draftMarks.map((row) => row.id);

  if (draftMarkIds.length > 0) {
    await executor
      .delete(studentMarkComponentDrafts)
      .where(
        and(
          eq(studentMarkComponentDrafts.schoolId, schoolId),
          inArray(studentMarkComponentDrafts.studentMarkId, draftMarkIds),
        ),
      );
    await executor
      .delete(studentMarkDrafts)
      .where(and(eq(studentMarkDrafts.schoolId, schoolId), inArray(studentMarkDrafts.id, draftMarkIds)));
  }

  if (markIds.length > 0) {
    await executor
      .delete(studentMarkComponents)
      .where(
        and(
          eq(studentMarkComponents.schoolId, schoolId),
          inArray(studentMarkComponents.studentMarkId, markIds),
        ),
      );
    await executor
      .delete(studentMarks)
      .where(and(eq(studentMarks.schoolId, schoolId), inArray(studentMarks.id, markIds)));
  }

  await executor
    .delete(studentCoScholasticRecords)
    .where(
      and(
        eq(studentCoScholasticRecords.schoolId, schoolId),
        eq(studentCoScholasticRecords.studentId, studentId),
      ),
    );
  await executor
    .delete(studentSubjectRegistrations)
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.studentId, studentId),
      ),
    );
}

export async function deleteStudentRow(
  executor: DbExecutor,
  schoolId: string,
  id: string,
): Promise<Student | null> {
  const [row] = await executor
    .delete(students)
    .where(and(eq(students.schoolId, schoolId), eq(students.id, id)))
    .returning();
  return row ?? null;
}

export interface ClassSubjectOption {
  classSubjectId: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  isOptional: boolean;
  displayOrder: number;
}

export function listClassSubjectOptions(
  schoolId: string,
  academicYearId: string,
  classId: string,
): Promise<ClassSubjectOption[]> {
  return db
    .select({
      classSubjectId: classSubjects.id,
      subjectId: subjects.id,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      isOptional: classSubjects.isOptional,
      displayOrder: classSubjects.displayOrder,
    })
    .from(classSubjects)
    .innerJoin(
      subjects,
      and(eq(subjects.id, classSubjects.subjectId), eq(subjects.schoolId, schoolId)),
    )
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.academicYearId, academicYearId),
        eq(classSubjects.classId, classId),
      ),
    )
    .orderBy(asc(classSubjects.displayOrder), asc(subjects.name));
}

export interface RegistrationRow {
  id: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  status: 'ACTIVE' | 'DROPPED';
  registeredOn: string;
}

export function listRegistrations(
  schoolId: string,
  studentId: string,
  academicYearId: string,
  classId: string,
): Promise<RegistrationRow[]> {
  return db
    .select({
      id: studentSubjectRegistrations.id,
      subjectId: subjects.id,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      status: studentSubjectRegistrations.status,
      registeredOn: studentSubjectRegistrations.registeredOn,
    })
    .from(studentSubjectRegistrations)
    .innerJoin(
      subjects,
      and(eq(subjects.id, studentSubjectRegistrations.subjectId), eq(subjects.schoolId, schoolId)),
    )
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.studentId, studentId),
        eq(studentSubjectRegistrations.academicYearId, academicYearId),
        eq(studentSubjectRegistrations.classId, classId),
      ),
    )
    .orderBy(asc(subjects.name));
}

export interface ClassRegistrationRow extends RegistrationRow {
  studentId: string;
}

export function listRegistrationsForClass(
  schoolId: string,
  academicYearId: string,
  classId: string,
): Promise<ClassRegistrationRow[]> {
  return db
    .select({
      id: studentSubjectRegistrations.id,
      studentId: studentSubjectRegistrations.studentId,
      subjectId: subjects.id,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      status: studentSubjectRegistrations.status,
      registeredOn: studentSubjectRegistrations.registeredOn,
    })
    .from(studentSubjectRegistrations)
    .innerJoin(
      subjects,
      and(eq(subjects.id, studentSubjectRegistrations.subjectId), eq(subjects.schoolId, schoolId)),
    )
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.academicYearId, academicYearId),
        eq(studentSubjectRegistrations.classId, classId),
      ),
    )
    .orderBy(asc(subjects.name));
}

export async function upsertRegistration(
  executor: DbExecutor,
  values: typeof studentSubjectRegistrations.$inferInsert,
): Promise<void> {
  await executor
    .insert(studentSubjectRegistrations)
    .values(values)
    .onConflictDoUpdate({
      target: [
        studentSubjectRegistrations.schoolId,
        studentSubjectRegistrations.studentId,
        studentSubjectRegistrations.academicYearId,
        studentSubjectRegistrations.subjectId,
      ],
      set: { status: 'ACTIVE', classId: values.classId, updatedAt: new Date() },
    });
}

/** One UPDATE for the whole spreadsheet import instead of one per matched row. */
export async function bulkUpdateImportedStudents(
  executor: DbExecutor,
  schoolId: string,
  rows: Array<{
    studentId: string;
    fullName: string;
    dateOfBirth: string;
    gender: 'MALE' | 'FEMALE' | 'OTHER';
    guardianName: string;
    guardianMobile: string | null;
    email: string | null;
    address: string | null;
  }>,
): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((row) => row.studentId);
  const fullNames = rows.map((row) => row.fullName);
  const datesOfBirth = rows.map((row) => row.dateOfBirth);
  const genders = rows.map((row) => row.gender);
  const guardianNames = rows.map((row) => row.guardianName);
  const guardianMobiles = rows.map((row) => row.guardianMobile);
  const emails = rows.map((row) => row.email);
  const addresses = rows.map((row) => row.address);
  await executor.execute(sql`
    update ${students} as s
    set full_name = u.full_name,
        date_of_birth = u.date_of_birth,
        gender = u.gender::gender,
        guardian_name = u.guardian_name,
        guardian_mobile = u.guardian_mobile,
        email = u.email,
        address = u.address,
        updated_at = now()
    from (
      select * from unnest(
        ${ids}::uuid[],
        ${fullNames}::text[],
        ${datesOfBirth}::date[],
        ${genders}::text[],
        ${guardianNames}::text[],
        ${guardianMobiles}::text[],
        ${emails}::text[],
        ${addresses}::text[]
      ) as t(id, full_name, date_of_birth, gender, guardian_name, guardian_mobile, email, address)
    ) as u
    where s.id = u.id and s.school_id = ${schoolId}::uuid
  `);
}

export async function upsertRegistrationsBatch(
  executor: DbExecutor,
  values: (typeof studentSubjectRegistrations.$inferInsert)[],
): Promise<void> {
  if (values.length === 0) return;
  await executor
    .insert(studentSubjectRegistrations)
    .values(values)
    .onConflictDoUpdate({
      target: [
        studentSubjectRegistrations.schoolId,
        studentSubjectRegistrations.studentId,
        studentSubjectRegistrations.academicYearId,
        studentSubjectRegistrations.subjectId,
      ],
      set: {
        status: 'ACTIVE',
        classId: sql`excluded.class_id`,
        updatedAt: new Date(),
      },
    });
}

export async function dropRegistrations(
  executor: DbExecutor,
  schoolId: string,
  studentId: string,
  academicYearId: string,
  classId: string,
  keepSubjectIds: string[],
): Promise<void> {
  const keep = keepSubjectIds.length > 0 ? keepSubjectIds : ['00000000-0000-0000-0000-000000000000'];
  await executor
    .update(studentSubjectRegistrations)
    .set({ status: 'DROPPED', updatedAt: new Date() })
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.studentId, studentId),
        eq(studentSubjectRegistrations.academicYearId, academicYearId),
        eq(studentSubjectRegistrations.classId, classId),
        eq(studentSubjectRegistrations.status, 'ACTIVE'),
        sql`${studentSubjectRegistrations.subjectId} not in (${sql.join(
          keep.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    );
}

/** Drops the unselected optional subjects for many students in one statement. */
export async function dropRegistrationsBatch(
  executor: DbExecutor,
  schoolId: string,
  rows: Array<{
    studentId: string;
    academicYearId: string;
    classId: string;
    keepSubjectIds: string[];
  }>,
): Promise<void> {
  if (rows.length === 0) return;
  const values = sql.join(
    rows.map((row) => {
      const keep =
        row.keepSubjectIds.length === 0
          ? sql`'{}'::uuid[]`
          : sql`ARRAY[${sql.join(
              row.keepSubjectIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )}]::uuid[]`;
      return sql`(${row.studentId}::uuid, ${row.academicYearId}::uuid, ${row.classId}::uuid, ${keep})`;
    }),
    sql`, `,
  );
  await executor.execute(sql`
    UPDATE student_subject_registrations AS r
    SET status = 'DROPPED', updated_at = now()
    FROM (VALUES ${values}) AS v(student_id, academic_year_id, class_id, keep_ids)
    WHERE r.school_id = ${schoolId}
      AND r.student_id = v.student_id
      AND r.academic_year_id = v.academic_year_id
      AND r.class_id = v.class_id
      AND r.status = 'ACTIVE'
      AND r.subject_id <> ALL(v.keep_ids)
  `);
}

export async function teacherCanReadStudent(
  schoolId: string,
  teacherId: string,
  studentId: string,
): Promise<boolean> {
  const assigned = await listAssignedClassIds(schoolId, teacherId);
  if (assigned.length === 0) return false;
  const [row] = await db
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.id, studentId),
        inArray(students.classId, assigned),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/* ------------------------------------------------------------------ */
/* Spreadsheet import                                                   */
/* ------------------------------------------------------------------ */

const IMPORT_INSERT_CHUNK_SIZE = 500;

/** Existing students in the target placement, keyed for import upserts. */
export async function findStudentsByRollNumbers(
  schoolId: string,
  academicYearId: string,
  classId: string,
  values: string[],
): Promise<Student[]> {
  if (values.length === 0) return [];
  return db
    .select()
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        eq(students.classId, classId),
        inArray(students.rollNumber, values),
      ),
    );
}

/** Insert validated students in bounded batches inside the caller's transaction. */
export async function insertStudentsBatch(tx: Tx, values: NewStudent[]): Promise<number> {
  for (let index = 0; index < values.length; index += IMPORT_INSERT_CHUNK_SIZE) {
    await tx.insert(students).values(values.slice(index, index + IMPORT_INSERT_CHUNK_SIZE));
  }
  return values.length;
}
