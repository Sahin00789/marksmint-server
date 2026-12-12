import { and, asc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import {
  academicYears,
  classes,
  coScholasticActivities,
  classCoScholasticActivities,
  studentCoScholasticRecords,
  students,
  type ClassCoScholasticActivity,
  type CoScholasticActivity,
} from '../../db/schema/index.js';

export async function listActivities(
  schoolId: string,
  input: { q?: string; status?: 'ACTIVE' | 'ARCHIVED'; offset: number; limit: number },
): Promise<{ rows: CoScholasticActivity[]; total: number }> {
  const conditions = [eq(coScholasticActivities.schoolId, schoolId)];
  if (input.status) conditions.push(eq(coScholasticActivities.status, input.status));
  if (input.q) {
    const term = `%${input.q}%`;
    conditions.push(
      or(
        ilike(coScholasticActivities.name, term),
        ilike(coScholasticActivities.code, term),
      )!,
    );
  }
  const where = and(...conditions);
  const [rows, countRow] = await Promise.all([
    db
      .select()
      .from(coScholasticActivities)
      .where(where)
      .orderBy(asc(coScholasticActivities.name))
      .offset(input.offset)
      .limit(input.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(coScholasticActivities).where(where),
  ]);
  return { rows, total: countRow[0]?.count ?? 0 };
}

export async function findActivity(schoolId: string, id: string): Promise<CoScholasticActivity | null> {
  const [row] = await db
    .select()
    .from(coScholasticActivities)
    .where(and(eq(coScholasticActivities.schoolId, schoolId), eq(coScholasticActivities.id, id)))
    .limit(1);
  return row ?? null;
}

export async function insertActivity(
  executor: DbExecutor,
  values: typeof coScholasticActivities.$inferInsert,
): Promise<CoScholasticActivity> {
  const [row] = await executor.insert(coScholasticActivities).values(values).returning();
  if (!row) throw new Error('Failed to create co-curricular activity');
  return row;
}

export async function updateActivity(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof coScholasticActivities.$inferInsert>,
): Promise<CoScholasticActivity | null> {
  const [row] = await executor
    .update(coScholasticActivities)
    .set(values)
    .where(and(eq(coScholasticActivities.schoolId, schoolId), eq(coScholasticActivities.id, id)))
    .returning();
  return row ?? null;
}

export async function activeActivityUsageCount(
  schoolId: string,
  activityId: string,
): Promise<number> {
  const rows = await db
    .select({ id: classCoScholasticActivities.id })
    .from(classCoScholasticActivities)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.id, classCoScholasticActivities.academicYearId),
        eq(academicYears.schoolId, classCoScholasticActivities.schoolId),
      ),
    )
    .where(
      and(
        eq(classCoScholasticActivities.schoolId, schoolId),
        eq(classCoScholasticActivities.activityId, activityId),
        ne(academicYears.status, 'CLOSED'),
      ),
    );
  return rows.length;
}

export async function findAcademicYear(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findClass(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, id)))
    .limit(1);
  return row ?? null;
}

export interface ClassActivityRow {
  id: string;
  academicYearId: string;
  classId: string;
  activityId: string;
  activityName: string;
  activityCode: string;
  activityStatus: 'ACTIVE' | 'ARCHIVED';
  displayOrder: number;
}

export function listClassActivities(
  schoolId: string,
  classId: string,
  academicYearId: string,
): Promise<ClassActivityRow[]> {
  return db
    .select({
      id: classCoScholasticActivities.id,
      academicYearId: classCoScholasticActivities.academicYearId,
      classId: classCoScholasticActivities.classId,
      activityId: coScholasticActivities.id,
      activityName: coScholasticActivities.name,
      activityCode: coScholasticActivities.code,
      activityStatus: coScholasticActivities.status,
      displayOrder: classCoScholasticActivities.displayOrder,
    })
    .from(classCoScholasticActivities)
    .innerJoin(
      coScholasticActivities,
      and(
        eq(coScholasticActivities.id, classCoScholasticActivities.activityId),
        eq(coScholasticActivities.schoolId, schoolId),
      ),
    )
    .where(
      and(
        eq(classCoScholasticActivities.schoolId, schoolId),
        eq(classCoScholasticActivities.classId, classId),
        eq(classCoScholasticActivities.academicYearId, academicYearId),
      ),
    )
    .orderBy(asc(classCoScholasticActivities.displayOrder), asc(coScholasticActivities.name));
}

export async function findClassActivity(
  schoolId: string,
  id: string,
): Promise<ClassCoScholasticActivity | null> {
  const [row] = await db
    .select()
    .from(classCoScholasticActivities)
    .where(and(eq(classCoScholasticActivities.schoolId, schoolId), eq(classCoScholasticActivities.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findClassActivityPair(
  schoolId: string,
  academicYearId: string,
  classId: string,
  activityId: string,
): Promise<ClassCoScholasticActivity | null> {
  const [row] = await db
    .select()
    .from(classCoScholasticActivities)
    .where(
      and(
        eq(classCoScholasticActivities.schoolId, schoolId),
        eq(classCoScholasticActivities.academicYearId, academicYearId),
        eq(classCoScholasticActivities.classId, classId),
        eq(classCoScholasticActivities.activityId, activityId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertClassActivity(
  executor: DbExecutor,
  values: typeof classCoScholasticActivities.$inferInsert,
): Promise<ClassCoScholasticActivity> {
  const [row] = await executor.insert(classCoScholasticActivities).values(values).returning();
  if (!row) throw new Error('Failed to assign co-curricular activity');
  return row;
}

export async function updateClassActivity(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof classCoScholasticActivities.$inferInsert>,
): Promise<ClassCoScholasticActivity | null> {
  const [row] = await executor
    .update(classCoScholasticActivities)
    .set(values)
    .where(and(eq(classCoScholasticActivities.schoolId, schoolId), eq(classCoScholasticActivities.id, id)))
    .returning();
  return row ?? null;
}

export async function updateClassActivityDisplayOrders(
  executor: DbExecutor,
  schoolId: string,
  updates: Array<{ id: string; displayOrder: number }>,
): Promise<void> {
  if (updates.length === 0) return;
  const values = sql.join(
    updates.map(
      (update) => sql`(${update.id}::uuid, ${update.displayOrder}::int)`,
    ),
    sql`, `,
  );
  await executor.execute(sql`
    UPDATE class_co_scholastic_activities AS a
    SET display_order = v.display_order
    FROM (VALUES ${values}) AS v(id, display_order)
    WHERE a.school_id = ${schoolId} AND a.id = v.id
  `);
}

export async function deleteClassActivity(
  executor: DbExecutor,
  schoolId: string,
  id: string,
): Promise<boolean> {
  const rows = await executor
    .delete(classCoScholasticActivities)
    .where(and(eq(classCoScholasticActivities.schoolId, schoolId), eq(classCoScholasticActivities.id, id)))
    .returning({ id: classCoScholasticActivities.id });
  return rows.length > 0;
}

/** Raw class-activity rows, used to reconcile the whole assignment in one call. */
export function listClassActivityEntities(
  executor: DbExecutor,
  schoolId: string,
  classId: string,
  academicYearId: string,
): Promise<ClassCoScholasticActivity[]> {
  return executor
    .select()
    .from(classCoScholasticActivities)
    .where(
      and(
        eq(classCoScholasticActivities.schoolId, schoolId),
        eq(classCoScholasticActivities.classId, classId),
        eq(classCoScholasticActivities.academicYearId, academicYearId),
      ),
    )
    .orderBy(asc(classCoScholasticActivities.displayOrder));
}

export async function findActivitiesByIds(
  schoolId: string,
  ids: string[],
): Promise<CoScholasticActivity[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(coScholasticActivities)
    .where(
      and(eq(coScholasticActivities.schoolId, schoolId), inArray(coScholasticActivities.id, ids)),
    );
}

export async function insertClassActivitiesBatch(
  executor: DbExecutor,
  values: (typeof classCoScholasticActivities.$inferInsert)[],
): Promise<ClassCoScholasticActivity[]> {
  if (values.length === 0) return [];
  return executor.insert(classCoScholasticActivities).values(values).returning();
}

export async function deleteClassActivitiesByIds(
  executor: DbExecutor,
  schoolId: string,
  ids: string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await executor
    .delete(classCoScholasticActivities)
    .where(
      and(
        eq(classCoScholasticActivities.schoolId, schoolId),
        inArray(classCoScholasticActivities.id, ids),
      ),
    )
    .returning({ id: classCoScholasticActivities.id });
  return rows.length;
}

export async function upsertStudentRecords(
  executor: DbExecutor,
  values: (typeof studentCoScholasticRecords.$inferInsert)[],
): Promise<void> {
  if (values.length === 0) return;
  await executor
    .insert(studentCoScholasticRecords)
    .values(values)
    .onConflictDoUpdate({
      target: [
        studentCoScholasticRecords.schoolId,
        studentCoScholasticRecords.academicYearId,
        studentCoScholasticRecords.classId,
        studentCoScholasticRecords.studentId,
        studentCoScholasticRecords.activityId,
      ],
      set: { grade: sql`excluded.grade`, updatedAt: new Date() },
    });
}

export interface StudentCoRecordRow {
  id: string;
  studentId: string;
  studentName: string;
  rollNumber: string | null;
  activityId: string;
  activityName: string;
  grade: string;
  updatedAt: Date;
}

export function listStudentRecords(
  schoolId: string,
  academicYearId: string,
  classId: string,
): Promise<StudentCoRecordRow[]> {
  return db
    .select({
      id: studentCoScholasticRecords.id,
      studentId: studentCoScholasticRecords.studentId,
      studentName: students.fullName,
      rollNumber: students.rollNumber,
      activityId: studentCoScholasticRecords.activityId,
      activityName: coScholasticActivities.name,
      grade: studentCoScholasticRecords.grade,
      updatedAt: studentCoScholasticRecords.updatedAt,
    })
    .from(studentCoScholasticRecords)
    .innerJoin(
      students,
      and(eq(students.id, studentCoScholasticRecords.studentId), eq(students.schoolId, schoolId)),
    )
    .innerJoin(
      coScholasticActivities,
      and(
        eq(coScholasticActivities.id, studentCoScholasticRecords.activityId),
        eq(coScholasticActivities.schoolId, schoolId),
      ),
    )
    .where(
      and(
        eq(studentCoScholasticRecords.schoolId, schoolId),
        eq(studentCoScholasticRecords.academicYearId, academicYearId),
        eq(studentCoScholasticRecords.classId, classId),
      ),
    )
    .orderBy(
      ...orderByRollNumber(students.rollNumber, students.fullName),
      asc(coScholasticActivities.name),
    );
}

export function listStudentsForRecords(
  schoolId: string,
  academicYearId: string,
  classId: string,
) {
  return db
    .select({
      id: students.id,
      fullName: students.fullName,
      rollNumber: students.rollNumber,
    })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        eq(students.classId, classId),
        eq(students.status, 'ACTIVE'),
      ),
    )
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));
}

export async function upsertStudentRecord(
  executor: DbExecutor,
  values: typeof studentCoScholasticRecords.$inferInsert,
): Promise<void> {
  await executor
    .insert(studentCoScholasticRecords)
    .values(values)
    .onConflictDoUpdate({
      target: [
        studentCoScholasticRecords.schoolId,
        studentCoScholasticRecords.academicYearId,
        studentCoScholasticRecords.classId,
        studentCoScholasticRecords.studentId,
        studentCoScholasticRecords.activityId,
      ],
      set: { grade: values.grade, updatedAt: new Date() },
    });
}
