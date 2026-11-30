import { and, asc, desc, eq, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  academicYears,
  teacherSubjectAssignments,
  userSessions,
  users,
  type User,
} from '../../db/schema/index.js';

export async function listTeachers(
  schoolId: string,
  input: {
    q?: string;
    status?: 'ACTIVE' | 'INACTIVE' | 'LOCKED';
    offset: number;
    limit: number;
  },
): Promise<{ rows: User[]; total: number }> {
  const conditions = [eq(users.schoolId, schoolId), eq(users.role, 'TEACHER')];
  if (input.status) conditions.push(eq(users.status, input.status));
  if (input.q) {
    const term = `%${input.q}%`;
    conditions.push(
      or(ilike(users.fullName, term), ilike(users.email, term), ilike(users.teacherCode, term))!,
    );
  }
  const where = and(...conditions);
  const [rows, countRow] = await Promise.all([
    db
      .select()
      .from(users)
      .where(where)
      .orderBy(asc(users.fullName))
      .offset(input.offset)
      .limit(input.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(users).where(where),
  ]);
  return { rows, total: countRow[0]?.count ?? 0 };
}

export async function findTeacher(schoolId: string, id: string): Promise<User | null> {
  const [row] = await db
    .select()
    .from(users)
    .where(
      and(eq(users.schoolId, schoolId), eq(users.id, id), eq(users.role, 'TEACHER')),
    )
    .limit(1);
  return row ?? null;
}

export async function findUserWithEmail(email: string): Promise<User | null> {
  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return row ?? null;
}

export async function insertTeacher(
  executor: DbExecutor,
  values: typeof users.$inferInsert,
): Promise<User> {
  const [row] = await executor.insert(users).values(values).returning();
  if (!row) throw new Error('Failed to create teacher');
  return row;
}

export async function updateTeacher(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof users.$inferInsert>,
): Promise<User | null> {
  const [row] = await executor
    .update(users)
    .set(values)
    .where(and(eq(users.schoolId, schoolId), eq(users.id, id), eq(users.role, 'TEACHER')))
    .returning();
  return row ?? null;
}

export async function countActiveSessions(schoolId: string, teacherId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userSessions)
    .where(
      and(
        eq(userSessions.schoolId, schoolId),
        eq(userSessions.userId, teacherId),
        isNull(userSessions.revokedAt),
      ),
    );
  return row?.count ?? 0;
}

export async function revokeTeacherSessions(
  executor: DbExecutor,
  schoolId: string,
  teacherId: string,
  reason: string,
): Promise<void> {
  await executor
    .update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        eq(userSessions.schoolId, schoolId),
        eq(userSessions.userId, teacherId),
        isNull(userSessions.revokedAt),
      ),
    );
}

export async function findActiveAcademicYearId(schoolId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: academicYears.id })
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.status, 'ACTIVE')))
    .limit(1);
  return row?.id ?? null;
}

export async function revokeAssignmentsForYear(
  executor: DbExecutor,
  schoolId: string,
  teacherId: string,
  academicYearId: string,
  reason: string,
  actorId: string,
): Promise<void> {
  const now = new Date();
  await executor
    .update(teacherSubjectAssignments)
    .set({
      isActive: false,
      revokedAt: now,
      revokedBy: actorId,
      revokedReason: reason,
    })
    .where(
      and(
        eq(teacherSubjectAssignments.schoolId, schoolId),
        eq(teacherSubjectAssignments.teacherId, teacherId),
        eq(teacherSubjectAssignments.academicYearId, academicYearId),
        eq(teacherSubjectAssignments.isActive, true),
      ),
    );
}

export async function listAssignments(
  schoolId: string,
  teacherId: string,
  academicYearId?: string,
) {
  const conditions = [
    eq(teacherSubjectAssignments.schoolId, schoolId),
    eq(teacherSubjectAssignments.teacherId, teacherId),
  ];
  if (academicYearId) {
    conditions.push(eq(teacherSubjectAssignments.academicYearId, academicYearId));
  }
  return db
    .select()
    .from(teacherSubjectAssignments)
    .where(and(...conditions))
    .orderBy(desc(teacherSubjectAssignments.assignedAt));
}
