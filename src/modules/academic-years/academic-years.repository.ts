import { and, asc, desc, eq, gte, isNotNull, ne, lte, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import {
  academicYears,
  classes,
  students,
  type AcademicYear,
} from '../../db/schema/index.js';

export function listAcademicYears(schoolId: string): Promise<AcademicYear[]> {
  return db
    .select()
    .from(academicYears)
    .where(eq(academicYears.schoolId, schoolId))
    .orderBy(desc(academicYears.startDate), desc(academicYears.createdAt));
}

export async function findAcademicYear(
  schoolId: string,
  id: string,
): Promise<AcademicYear | null> {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findActiveAcademicYear(schoolId: string): Promise<AcademicYear | null> {
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.status, 'ACTIVE')))
    .limit(1);
  return row ?? null;
}

export async function findOverlappingYear(
  schoolId: string,
  startDate: string,
  endDate: string,
  excludeId?: string,
): Promise<AcademicYear | null> {
  const conditions = [
    eq(academicYears.schoolId, schoolId),
    lte(academicYears.startDate, endDate),
    gte(academicYears.endDate, startDate),
  ];
  if (excludeId) conditions.push(ne(academicYears.id, excludeId));
  const [row] = await db
    .select()
    .from(academicYears)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function insertAcademicYear(
  executor: DbExecutor,
  values: typeof academicYears.$inferInsert,
): Promise<AcademicYear> {
  const [row] = await executor.insert(academicYears).values(values).returning();
  if (!row) throw new Error('Failed to create academic year');
  return row;
}

export async function updateAcademicYear(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof academicYears.$inferInsert>,
): Promise<AcademicYear | null> {
  const [row] = await executor
    .update(academicYears)
    .set(values)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteAcademicYear(
  executor: DbExecutor,
  schoolId: string,
  id: string,
): Promise<AcademicYear | null> {
  const [row] = await executor
    .delete(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, id)))
    .returning();
  return row ?? null;
}

export async function listClasses(schoolId: string) {
  return db
    .select()
    .from(classes)
    .where(eq(classes.schoolId, schoolId))
    .orderBy(asc(classes.level), asc(classes.name));
}

export interface PromotionSourceRow {
  studentId: string;
  fullName: string;
  classId: string;
  className: string;
  classLevel: number;
  rollNumber: string | null;
}

export async function listPromotionSource(
  schoolId: string,
  academicYearId: string,
): Promise<PromotionSourceRow[]> {
  return db
    .select({
      studentId: students.id,
      fullName: students.fullName,
      classId: classes.id,
      className: classes.name,
      classLevel: classes.level,
      rollNumber: students.rollNumber,
    })
    .from(students)
    .innerJoin(
      classes,
      and(eq(classes.id, students.classId), eq(classes.schoolId, schoolId)),
    )
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        eq(students.status, 'ACTIVE'),
      ),
    )
    .orderBy(asc(classes.level), ...orderByRollNumber(students.rollNumber, students.fullName));
}

export async function listTargetRolls(
  schoolId: string,
  academicYearId: string,
): Promise<Array<{ studentId: string; classId: string; rollNumber: string }>> {
  const rows = await db
    .select({
      studentId: students.id,
      classId: students.classId,
      rollNumber: students.rollNumber,
    })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        isNotNull(students.classId),
        isNotNull(students.rollNumber),
      ),
    );
  return rows.map((row) => ({
    studentId: row.studentId,
    classId: row.classId!,
    rollNumber: row.rollNumber!,
  }));
}

export async function listTargetStudentIds(
  schoolId: string,
  academicYearId: string,
): Promise<string[]> {
  const rows = await db
    .select({ studentId: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
      ),
    );
  return rows.map((row) => row.studentId);
}

/**
 * Moves many students into the target year with one UPDATE ... FROM (VALUES)
 * instead of three statements per student.
 */
export async function bulkUpdateStudentPlacements(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  placements: Array<{ studentId: string; classId: string; rollNumber: string }>,
): Promise<void> {
  if (placements.length === 0) return;
  const values = sql.join(
    placements.map(
      (row) => sql`(${row.studentId}::uuid, ${row.classId}::uuid, ${row.rollNumber}::text)`,
    ),
    sql`, `,
  );
  await executor.execute(sql`
    update ${students}
    set academic_year_id = ${academicYearId}::uuid,
        class_id = v.class_id,
        roll_number = v.roll_number,
        updated_at = now()
    from (values ${values}) as v(student_id, class_id, roll_number)
    where ${students}.id = v.student_id
      and ${students}.school_id = ${schoolId}::uuid
  `);
}

export async function hasStudentInYear(
  executor: DbExecutor,
  schoolId: string,
  studentId: string,
  academicYearId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.id, studentId),
        eq(students.academicYearId, academicYearId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function rollTaken(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  rollNumber: string,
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
      ),
    )
    .limit(1);
  return Boolean(row);
}

