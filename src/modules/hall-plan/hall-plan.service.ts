import { db } from '../../db/db.js';
import type { ExamHallRoom } from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { duplicate, notFound } from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as schemas from './hall-plan.schemas.js';
import * as repo from './hall-plan.repository.js';

function toRoom(row: ExamHallRoom): schemas.ExamHallRoom {
  return {
    id: row.id,
    examinationId: row.examinationId,
    name: row.name,
    columnBenches: row.columnBenches ?? [1],
    allowedClassIds: row.allowedClassIds ?? [],
    genderPolicy: row.genderPolicy,
    seatsPerBench: row.seatsPerBench,
    avoidSameClassAdjacent: row.avoidSameClassAdjacent,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listRooms(auth: AuthContext, examinationId: string) {
  const rows = await repo.listRooms(auth.school.id, examinationId);
  return rows.map(toRoom);
}

export async function createRoom(
  auth: AuthContext,
  input: schemas.CreateExamHallRoomInput,
  meta: RequestMeta,
) {
  const exam = await repo.findExamination(auth.school.id, input.examinationId);
  if (!exam) throw notFound('Examination not found.');

  try {
    const row = await repo.insertRoom(db, {
      schoolId: auth.school.id,
      examinationId: input.examinationId,
      name: input.name,
      columnBenches: input.columnBenches,
      allowedClassIds: input.allowedClassIds,
      genderPolicy: input.genderPolicy,
      seatsPerBench: input.seatsPerBench,
      avoidSameClassAdjacent: input.avoidSameClassAdjacent,
      createdBy: auth.user.id,
    });
    const result = toRoom(row);

    return result;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A room with that name already exists for this examination.');
    }
    throw error;
  }
}

export async function updateRoom(
  auth: AuthContext,
  id: string,
  input: schemas.UpdateExamHallRoomInput,
  meta: RequestMeta,
) {
  const existing = await repo.findRoom(auth.school.id, id);
  if (!existing) throw notFound('Room not found.');

  try {
    const row = await repo.updateRoom(db, auth.school.id, id, {
      name: input.name,
      columnBenches: input.columnBenches,
      allowedClassIds: input.allowedClassIds,
      genderPolicy: input.genderPolicy,
      seatsPerBench: input.seatsPerBench,
      avoidSameClassAdjacent: input.avoidSameClassAdjacent,
    });
    if (!row) throw notFound('Room not found.');
    const result = toRoom(row);

    return result;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('A room with that name already exists for this examination.');
    }
    throw error;
  }
}

export async function deleteRoom(auth: AuthContext, id: string, meta: RequestMeta) {
  const existing = await repo.findRoom(auth.school.id, id);
  if (!existing) throw notFound('Room not found.');

  const row = await repo.deleteRoom(db, auth.school.id, id);
  if (!row) throw notFound('Room not found.');

  return { id: row.id };
}
