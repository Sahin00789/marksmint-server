import { eq } from 'drizzle-orm';
import { db } from '../../db/db.js';
import { classes, type AcademicYear } from '../../db/schema/index.js';
import { activeYearConflict, duplicate, invalidState, notFound, validationError } from '../../shared/errors.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../shared/database.js';
import { invalidatePublicResultsCache } from '../../shared/public-results-cache.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './academic-years.repository.js';
import type {
  CreateAcademicYearInput,
  PromotionCommitInput,
  UpdateAcademicYearInput,
} from './academic-years.schemas.js';

function toAcademicYear(year: AcademicYear) {
  return {
    id: year.id,
    name: year.name,
    startDate: year.startDate,
    endDate: year.endDate,
    status: year.status,
    activatedAt: year.activatedAt?.toISOString() ?? null,
    closedAt: year.closedAt?.toISOString() ?? null,
    createdAt: year.createdAt.toISOString(),
  };
}

async function requireYear(schoolId: string, id: string): Promise<AcademicYear> {
  const year = await repo.findAcademicYear(schoolId, id);
  if (!year) throw notFound('Academic year not found.');
  return year;
}

async function assertNoOverlap(
  schoolId: string,
  startDate: string,
  endDate: string,
  excludeId?: string,
) {
  if (endDate <= startDate) {
    throw validationError('The end date must be after the start date.', [
      { path: 'endDate', message: 'End date must be after the start date.' },
    ]);
  }
  const overlap = await repo.findOverlappingYear(schoolId, startDate, endDate, excludeId);
  if (overlap) {
    throw invalidState(`These dates overlap with ${overlap.name}.`, [
      { path: 'startDate', message: `Overlaps with ${overlap.name}.` },
    ]);
  }
}

export async function listAcademicYears(auth: AuthContext) {
  const rows = await repo.listAcademicYears(auth.school.id);
  return rows.map(toAcademicYear);
}

export async function getAcademicYear(auth: AuthContext, id: string) {
  return toAcademicYear(await requireYear(auth.school.id, id));
}

export async function createAcademicYear(
  auth: AuthContext,
  input: CreateAcademicYearInput,
  meta: RequestMeta,
) {
  await assertNoOverlap(auth.school.id, input.startDate, input.endDate);
  const status = input.status ?? 'PLANNED';
  const active = await repo.findActiveAcademicYear(auth.school.id);
  if (status === 'ACTIVE' && active) {
    throw activeYearConflict('Another academic year is already active.', [
      { path: 'status', message: 'Close the active year first.' },
    ]);
  }

  try {
    const created = await repo.insertAcademicYear(db, {
      schoolId: auth.school.id,
      name: input.name,
      startDate: input.startDate,
      endDate: input.endDate,
      status,
      activatedAt: status === 'ACTIVE' ? new Date() : null,
      activatedBy: status === 'ACTIVE' ? auth.user.id : null,
      createdBy: auth.user.id,
    });

    await invalidatePublicResultsCache();
    return toAcademicYear(created);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('An academic year with that name or date range already exists.');
    }
    throw error;
  }
}

export async function updateAcademicYear(
  auth: AuthContext,
  id: string,
  input: UpdateAcademicYearInput,
  meta: RequestMeta,
) {
  const existing = await requireYear(auth.school.id, id);
  if (existing.status === 'CLOSED') {
    throw invalidState('Closed academic years cannot be edited.');
  }
  const startDate = input.startDate ?? existing.startDate;
  const endDate = input.endDate ?? existing.endDate;
  const datesChanged = startDate !== existing.startDate || endDate !== existing.endDate;
  if (existing.status === 'ACTIVE' && datesChanged) {
    throw invalidState('Dates cannot be changed while the academic year is active.');
  }
  if (datesChanged) await assertNoOverlap(auth.school.id, startDate, endDate, id);

  try {
    const updated = await repo.updateAcademicYear(db, auth.school.id, id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(datesChanged ? { startDate, endDate } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw notFound('Academic year not found.');

    await invalidatePublicResultsCache();
    return toAcademicYear(updated);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('An academic year with that name already exists.');
    throw error;
  }
}

export async function activateAcademicYear(
  auth: AuthContext,
  id: string,
  closeCurrent: boolean,
  reason: string | undefined,
  meta: RequestMeta,
) {
  const target = await requireYear(auth.school.id, id);
  if (target.status === 'CLOSED') throw invalidState('A closed academic year cannot be activated.');

  await db.transaction(async (tx) => {
    const active = await repo.findActiveAcademicYear(auth.school.id);
    if (active && active.id !== target.id) {
      if (!closeCurrent) {
        throw activeYearConflict(`Close ${active.name} before activating another year.`);
      }
      await repo.updateAcademicYear(tx, auth.school.id, active.id, {
        status: 'CLOSED',
        closedAt: new Date(),
        closedBy: auth.user.id,
        updatedAt: new Date(),
      });

    }
    if (target.status !== 'ACTIVE') {
      await repo.updateAcademicYear(tx, auth.school.id, id, {
        status: 'ACTIVE',
        activatedAt: new Date(),
        activatedBy: auth.user.id,
        updatedAt: new Date(),
      });
    }

  });

  await invalidatePublicResultsCache();
  return toAcademicYear(await requireYear(auth.school.id, id));
}

export async function closeAcademicYear(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  const existing = await requireYear(auth.school.id, id);
  if (existing.status === 'CLOSED') throw invalidState('This academic year is already closed.');
  const updated = await repo.updateAcademicYear(db, auth.school.id, id, {
    status: 'CLOSED',
    closedAt: new Date(),
    closedBy: auth.user.id,
    updatedAt: new Date(),
  });
  if (!updated) throw notFound('Academic year not found.');

  await invalidatePublicResultsCache();
  return toAcademicYear(updated);
}

export async function deleteAcademicYear(
  auth: AuthContext,
  id: string,
  typedName: string,
  meta: RequestMeta,
) {
  const year = await requireYear(auth.school.id, id);
  if (year.status === 'ACTIVE') {
    throw invalidState('Close the active academic year before deleting it.', [
      { path: 'name', message: 'Close the active year first.' },
    ]);
  }
  if (typedName.trim() !== year.name) {
    throw validationError('The typed session name does not match this academic year.', [
      { path: 'name', message: `Type ${year.name} exactly to confirm.` },
    ]);
  }

  try {
    await repo.deleteAcademicYear(db, auth.school.id, id);
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw invalidState(
        'This academic year still has records attached to it. Remove or move those records before deleting.',
        [{ path: 'name', message: 'The session is still referenced by existing records.' }],
      );
    }
    throw error;
  }

  await invalidatePublicResultsCache();
  return { id };
}

interface PlanEntry {
  studentId: string;
  fullName: string;
  currentClassId: string;
  currentRollNumber: string | null;
  proposedClassId: string | null;
  proposedRollNumber: string | null;
  action: 'PROMOTE' | 'RETAIN' | 'SKIP';
  eligible: boolean;
  blockedReason?: string;
}

async function buildPromotionPlan(
  schoolId: string,
  fromYear: AcademicYear,
  toYear: AcademicYear,
): Promise<PlanEntry[]> {
  if (toYear.status === 'CLOSED') {
    throw invalidState('Cannot promote into a closed academic year.');
  }
  const [source, allClasses, targetRolls, targetStudentIds] = await Promise.all([
    repo.listPromotionSource(schoolId, fromYear.id),
    repo.listClasses(schoolId),
    repo.listTargetRolls(schoolId, toYear.id),
    repo.listTargetStudentIds(schoolId, toYear.id),
  ]);
  const byLevel = new Map(allClasses.map((row) => [row.level, row]));
  const existingStudents = new Set(targetStudentIds);
  const usedRolls = new Map<string, Set<string>>();
  const nextRoll = new Map<string, number>();
  for (const roll of targetRolls) {
    if (!usedRolls.has(roll.classId)) usedRolls.set(roll.classId, new Set());
    usedRolls.get(roll.classId)!.add(roll.rollNumber);
  }

  return source.map((row) => {
    const nextClass = byLevel.get(row.classLevel + 1);
    let action: PlanEntry['action'] = nextClass ? 'PROMOTE' : 'SKIP';
    let proposedClassId = nextClass?.id ?? null;
    let blockedReason: string | undefined;
    if (!nextClass) blockedReason = 'No higher class is configured.';
    else if (nextClass.status !== 'ACTIVE') {
      blockedReason = `${nextClass.name} is archived.`;
      action = 'RETAIN';
      proposedClassId = row.classId;
    }
    if (existingStudents.has(row.studentId)) {
      blockedReason = 'The student is already placed in the target year.';
      action = 'SKIP';
    }

    let proposedRollNumber: string | null = null;
    if (action !== 'SKIP' && proposedClassId) {
      const used = usedRolls.get(proposedClassId) ?? new Set<string>();
      usedRolls.set(proposedClassId, used);
      let candidate = nextRoll.get(proposedClassId) ?? 1;
      while (used.has(String(candidate))) candidate += 1;
      proposedRollNumber = String(candidate);
      used.add(proposedRollNumber);
      nextRoll.set(proposedClassId, candidate + 1);
    }

    return {
      studentId: row.studentId,
      fullName: row.fullName,
      currentClassId: row.classId,
      currentRollNumber: row.rollNumber,
      proposedClassId,
      proposedRollNumber,
      action,
      eligible: !blockedReason,
      ...(blockedReason ? { blockedReason } : {}),
    };
  });
}

export async function previewPromotion(
  auth: AuthContext,
  fromId: string,
  toAcademicYearId: string,
) {
  const [fromYear, toYear] = await Promise.all([
    requireYear(auth.school.id, fromId),
    requireYear(auth.school.id, toAcademicYearId),
  ]);
  if (fromYear.id === toYear.id) throw invalidState('Choose a different target academic year.');
  const plan = await buildPromotionPlan(auth.school.id, fromYear, toYear);
  return {
    students: plan.map((row) => ({
      studentId: row.studentId,
      fullName: row.fullName,
      currentClassId: row.currentClassId,
      currentRollNumber: row.currentRollNumber,
      proposedClassId: row.proposedClassId,
      proposedRollNumber: row.proposedRollNumber,
      action: row.action,
      eligible: row.eligible,
      ...(row.blockedReason ? { blockedReason: row.blockedReason } : {}),
    })),
    summary: {
      total: plan.length,
      promote: plan.filter((row) => row.action === 'PROMOTE').length,
      retain: plan.filter((row) => row.action === 'RETAIN').length,
      skip: plan.filter((row) => row.action === 'SKIP').length,
      blocked: plan.filter((row) => !row.eligible).length,
    },
  };
}

export async function commitPromotion(
  auth: AuthContext,
  fromId: string,
  input: PromotionCommitInput,
  meta: RequestMeta,
) {
  const [fromYear, toYear] = await Promise.all([
    requireYear(auth.school.id, fromId),
    requireYear(auth.school.id, input.toAcademicYearId),
  ]);
  if (fromYear.id === toYear.id) throw invalidState('Choose a different target academic year.');
  const plan = await buildPromotionPlan(auth.school.id, fromYear, toYear);
  const planByStudent = new Map(plan.map((row) => [row.studentId, row]));
  const decisions = new Map(input.decisions.map((row) => [row.studentId, row]));
  for (const decision of input.decisions) {
    if (!planByStudent.has(decision.studentId)) {
      throw invalidState('A promotion decision does not belong to the source year.');
    }
  }

  const classRows = await db
    .select()
    .from(classes)
    .where(eq(classes.schoolId, auth.school.id));
  const classById = new Map(classRows.map((row) => [row.id, row]));

  const result = await db.transaction(async (tx) => {
    // Load the target year's rolls and placed students once, then validate the
    // whole plan in memory before issuing a single bulk UPDATE.
    const [targetRolls, targetStudentIds] = await Promise.all([
      repo.listTargetRolls(auth.school.id, toYear.id),
      repo.listTargetStudentIds(auth.school.id, toYear.id),
    ]);
    const targetStudents = new Set(targetStudentIds);
    const usedRolls = new Map<string, Set<string>>();
    for (const roll of targetRolls) {
      const used = usedRolls.get(roll.classId) ?? new Set<string>();
      used.add(roll.rollNumber);
      usedRolls.set(roll.classId, used);
    }

    const placements: Array<{ studentId: string; classId: string; rollNumber: string }> = [];
    let skipped = 0;

    for (const entry of plan) {
      const decision = decisions.get(entry.studentId);
      const action = decision?.action ?? entry.action;
      if (action === 'SKIP') {
        skipped += 1;
        continue;
      }
      if (!entry.eligible && entry.blockedReason) {
        throw invalidState(`${entry.fullName}: ${entry.blockedReason}`);
      }
      const classId = decision?.toClassId ?? entry.proposedClassId;
      if (!classId) throw invalidState(`${entry.fullName}: choose a target class.`);
      const targetClass = classById.get(classId);
      if (!targetClass || targetClass.status !== 'ACTIVE') {
        throw invalidState(`${entry.fullName}: the target class is not active.`);
      }
      const rollNumber = decision?.rollNumber ?? entry.proposedRollNumber;
      if (!rollNumber) throw invalidState(`${entry.fullName}: enter a roll number.`);
      if (targetStudents.has(entry.studentId)) {
        throw invalidState(`${entry.fullName} is already placed in the target year.`);
      }
      const used = usedRolls.get(classId) ?? new Set<string>();
      usedRolls.set(classId, used);
      if (used.has(rollNumber)) {
        throw duplicate(`${entry.fullName}: roll number ${rollNumber} is already in use.`, [
          { path: 'rollNumber', message: 'Roll number conflict.' },
        ]);
      }
      used.add(rollNumber);
      placements.push({ studentId: entry.studentId, classId, rollNumber });
    }

    await repo.bulkUpdateStudentPlacements(tx, auth.school.id, toYear.id, placements);
    return { placedStudents: placements.length, skipped };
  });

  return result;
}
