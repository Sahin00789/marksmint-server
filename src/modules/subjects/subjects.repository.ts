import { and, asc, eq, ilike, ne, or, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  academicYears,
  classSubjects,
  subjects,
  teacherSubjectAssignments,
  type Subject,
} from '../../db/schema/index.js';

export async function listSubjects(
  schoolId: string,
  input: {
    q?: string;
    status?: 'ACTIVE' | 'ARCHIVED';
    offset: number;
    limit: number;
  },
): Promise<{ rows: Subject[]; total: number }> {
  const conditions = [eq(subjects.schoolId, schoolId)];
  if (input.status) conditions.push(eq(subjects.status, input.status));
  if (input.q) {
    const term = `%${input.q}%`;
    conditions.push(or(ilike(subjects.name, term), ilike(subjects.code, term))!);
  }
  const where = and(...conditions);
  const [rows, countRow] = await Promise.all([
    db
      .select()
      .from(subjects)
      .where(where)
      .orderBy(asc(subjects.name))
      .offset(input.offset)
      .limit(input.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(subjects).where(where),
  ]);
  return { rows, total: countRow[0]?.count ?? 0 };
}

export async function findSubject(schoolId: string, id: string): Promise<Subject | null> {
  const [row] = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.schoolId, schoolId), eq(subjects.id, id)))
    .limit(1);
  return row ?? null;
}

export async function insertSubject(
  executor: DbExecutor,
  values: typeof subjects.$inferInsert,
): Promise<Subject> {
  const [row] = await executor.insert(subjects).values(values).returning();
  if (!row) throw new Error('Failed to create subject');
  return row;
}

export async function updateSubject(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof subjects.$inferInsert>,
): Promise<Subject | null> {
  const [row] = await executor
    .update(subjects)
    .set(values)
    .where(and(eq(subjects.schoolId, schoolId), eq(subjects.id, id)))
    .returning();
  return row ?? null;
}

export async function activeDependencyCount(schoolId: string, subjectId: string): Promise<number> {
  const [assignments, configs] = await Promise.all([
    db
      .select({ id: teacherSubjectAssignments.id })
      .from(teacherSubjectAssignments)
      .where(
        and(
          eq(teacherSubjectAssignments.schoolId, schoolId),
          eq(teacherSubjectAssignments.subjectId, subjectId),
          eq(teacherSubjectAssignments.isActive, true),
        ),
      ),
    db
      .select({ id: classSubjects.id })
      .from(classSubjects)
      .innerJoin(academicYears, eq(academicYears.id, classSubjects.academicYearId))
      .where(
        and(
          eq(classSubjects.schoolId, schoolId),
          eq(classSubjects.subjectId, subjectId),
          ne(academicYears.status, 'CLOSED'),
        ),
      ),
  ]);
  return assignments.length + configs.length;
}
