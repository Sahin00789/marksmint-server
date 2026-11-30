import { and, desc, eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  classes,
  subjects,
  teacherSubjectAssignments,
  users,
} from '../../db/schema/index.js';

export interface SubjectAssignmentRow {
  id: string;
  academicYearId: string;
  teacherId: string;
  teacherName: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  isActive: boolean;
  assignedAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
}

export async function listSubjectAssignments(
  schoolId: string,
  filters: {
    teacherId?: string;
    classId?: string;
    subjectId?: string;
    academicYearId?: string;
    isActive?: boolean;
  },
): Promise<SubjectAssignmentRow[]> {
  const conditions = [eq(teacherSubjectAssignments.schoolId, schoolId)];
  if (filters.teacherId) conditions.push(eq(teacherSubjectAssignments.teacherId, filters.teacherId));
  if (filters.classId) conditions.push(eq(teacherSubjectAssignments.classId, filters.classId));
  if (filters.subjectId) conditions.push(eq(teacherSubjectAssignments.subjectId, filters.subjectId));
  if (filters.academicYearId) {
    conditions.push(eq(teacherSubjectAssignments.academicYearId, filters.academicYearId));
  }
  if (filters.isActive !== undefined) {
    conditions.push(eq(teacherSubjectAssignments.isActive, filters.isActive));
  }
  return db
    .select({
      id: teacherSubjectAssignments.id,
      academicYearId: teacherSubjectAssignments.academicYearId,
      teacherId: teacherSubjectAssignments.teacherId,
      teacherName: users.fullName,
      classId: teacherSubjectAssignments.classId,
      className: classes.name,
      subjectId: teacherSubjectAssignments.subjectId,
      subjectName: subjects.name,
      isActive: teacherSubjectAssignments.isActive,
      assignedAt: teacherSubjectAssignments.assignedAt,
      revokedAt: teacherSubjectAssignments.revokedAt,
      revokedReason: teacherSubjectAssignments.revokedReason,
    })
    .from(teacherSubjectAssignments)
    .innerJoin(
      users,
      and(eq(users.id, teacherSubjectAssignments.teacherId), eq(users.schoolId, schoolId)),
    )
    .innerJoin(
      classes,
      and(eq(classes.id, teacherSubjectAssignments.classId), eq(classes.schoolId, schoolId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.id, teacherSubjectAssignments.subjectId), eq(subjects.schoolId, schoolId)),
    )
    .where(and(...conditions))
    .orderBy(desc(teacherSubjectAssignments.assignedAt));
}

export async function findSubjectAssignment(
  schoolId: string,
  id: string,
): Promise<SubjectAssignmentRow | null> {
  const rows = await listSubjectAssignments(schoolId, {});
  return rows.find((row) => row.id === id) ?? null;
}

export async function insertSubjectAssignment(
  executor: DbExecutor,
  values: typeof teacherSubjectAssignments.$inferInsert,
) {
  const [row] = await executor.insert(teacherSubjectAssignments).values(values).returning();
  if (!row) throw new Error('Failed to create assignment');
  return row;
}

export async function revokeSubjectAssignment(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  actorId: string,
  reason: string | null,
) {
  const [row] = await executor
    .update(teacherSubjectAssignments)
    .set({
      isActive: false,
      revokedAt: new Date(),
      revokedBy: actorId,
      revokedReason: reason,
    })
    .where(
      and(
        eq(teacherSubjectAssignments.schoolId, schoolId),
        eq(teacherSubjectAssignments.id, id),
      ),
    )
    .returning();
  return row ?? null;
}

