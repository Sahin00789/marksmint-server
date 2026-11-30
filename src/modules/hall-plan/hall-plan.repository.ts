import { and, asc, eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import { examHallRooms, examinations } from '../../db/schema/index.js';

export function listRooms(schoolId: string, examinationId: string) {
  return db
    .select()
    .from(examHallRooms)
    .where(
      and(
        eq(examHallRooms.schoolId, schoolId),
        eq(examHallRooms.examinationId, examinationId),
      ),
    )
    .orderBy(asc(examHallRooms.name));
}

export async function findRoom(schoolId: string, id: string) {
  const [row] = await db
    .select()
    .from(examHallRooms)
    .where(and(eq(examHallRooms.schoolId, schoolId), eq(examHallRooms.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findExamination(schoolId: string, examinationId: string) {
  const [row] = await db
    .select({ id: examinations.id })
    .from(examinations)
    .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, examinationId)))
    .limit(1);
  return row ?? null;
}

export async function insertRoom(
  executor: DbExecutor,
  values: typeof examHallRooms.$inferInsert,
) {
  const [row] = await executor.insert(examHallRooms).values(values).returning();
  if (!row) throw new Error('Failed to create exam hall room');
  return row;
}

export async function updateRoom(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof examHallRooms.$inferInsert>,
) {
  const [row] = await executor
    .update(examHallRooms)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(examHallRooms.schoolId, schoolId), eq(examHallRooms.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteRoom(executor: DbExecutor, schoolId: string, id: string) {
  const [row] = await executor
    .delete(examHallRooms)
    .where(and(eq(examHallRooms.schoolId, schoolId), eq(examHallRooms.id, id)))
    .returning();
  return row ?? null;
}
