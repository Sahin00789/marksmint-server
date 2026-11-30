import { db } from '../../db/db.js';
import {
  gradingSchemeBands,
  type GradingScheme,
  type GradingSchemeBand,
} from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import { duplicate, invalidState, notFound, validationError } from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './grading.repository.js';
import type {
  bandSchema,
  createGradingSchemeBodySchema,
  updateGradingSchemeBodySchema,
} from './grading.schemas.js';
import type { z } from 'zod';

type BandInput = z.infer<typeof bandSchema>;
type CreateSchemeInput = z.infer<typeof createGradingSchemeBodySchema>;
type UpdateSchemeInput = z.infer<typeof updateGradingSchemeBodySchema>;

function validateBands(bands: BandInput[]) {
  const sorted = [...bands].sort((a, b) => a.minPercentage - b.minPercentage);
  const seen = new Set<string>();
  let expected = 0;
  for (const band of sorted) {
    if (seen.has(band.grade)) {
      throw validationError(`Grade ${band.grade} appears more than once.`);
    }
    seen.add(band.grade);
    if (band.minPercentage !== expected) {
      throw validationError('Grade bands must cover 0-100 without gaps or overlaps.');
    }
    if (band.maxPercentage <= band.minPercentage) {
      throw validationError('Each grade band must have a maximum above its minimum.');
    }
    expected = band.maxPercentage;
  }
  if (expected !== 100) {
    throw validationError('Grade bands must end at 100%.');
  }
  return sorted;
}

function toBands(
  scheme: GradingScheme & { bands: GradingSchemeBand[] },
) {
  return scheme.bands.map((band) => ({
    id: band.id,
    grade: band.grade,
    minPercentage: band.minPercentage,
    maxPercentage: band.maxPercentage,
    gradePoint: band.gradePoint,
    isPass: band.isPass,
    sortOrder: band.sortOrder,
  }));
}

function toScheme(scheme: GradingScheme & { bands?: GradingSchemeBand[] }) {
  return {
    id: scheme.id,
    name: scheme.name,
    version: scheme.version,
    supersedesId: scheme.supersedesId,
    isDefault: scheme.isDefault,
    status: scheme.status,
    createdAt: scheme.createdAt.toISOString(),
    updatedAt: scheme.updatedAt.toISOString(),
    ...(scheme.bands ? { bands: toBands({ ...scheme, bands: scheme.bands }) } : {}),
  };
}

async function requireScheme(
  schoolId: string,
  id: string,
): Promise<GradingScheme & { bands: GradingSchemeBand[] }> {
  const row = await repo.findGradingScheme(schoolId, id);
  if (!row) throw notFound('Grading scheme not found.');
  return row;
}

function bandRows(schoolId: string, schemeId: string, bands: BandInput[]) {
  return bands.map((band) => ({
    schoolId,
    gradingSchemeId: schemeId,
    grade: band.grade,
    minPercentage: band.minPercentage.toFixed(2),
    maxPercentage: band.maxPercentage.toFixed(2),
    gradePoint: band.gradePoint === undefined || band.gradePoint === null
      ? null
      : band.gradePoint.toFixed(2),
    isPass: band.isPass,
    sortOrder: band.sortOrder,
  }));
}

export async function listGradingSchemes(
  auth: AuthContext,
  status?: 'ACTIVE' | 'ARCHIVED',
) {
  return (await repo.listGradingSchemes(auth.school.id, status)).map(toScheme);
}

export async function getGradingScheme(auth: AuthContext, id: string) {
  return toScheme(await requireScheme(auth.school.id, id));
}

export async function createGradingScheme(
  auth: AuthContext,
  input: CreateSchemeInput,
  meta: RequestMeta,
) {
  const bands = validateBands(input.bands);
  try {
    const scheme = await db.transaction(async (tx) => {
      if (input.isDefault) {
        await repo.clearDefaultGradingSchemes(tx, auth.school.id);
      }
      const created = await repo.insertGradingScheme(tx, {
        schoolId: auth.school.id,
        name: input.name,
        version: 1,
        isDefault: input.isDefault ?? false,
        status: 'ACTIVE',
        createdBy: auth.user.id,
      });
      await repo.replaceGradingBands(
        tx,
        auth.school.id,
        created.id,
        bandRows(auth.school.id, created.id, bands),
      );

      return created;
    });
    return toScheme(await requireScheme(auth.school.id, scheme.id));
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('A grading scheme with that name already exists.');
    throw error;
  }
}

export async function updateGradingScheme(
  auth: AuthContext,
  id: string,
  input: UpdateSchemeInput,
  meta: RequestMeta,
) {
  const existing = await requireScheme(auth.school.id, id);
  const bands = input.bands ? validateBands(input.bands) : null;
  if (input.isDefault === false && existing.isDefault) {
    throw invalidState('Set another scheme as default instead of unsetting the only default.');
  }
  if (input.status === 'ARCHIVED' && existing.isDefault) {
    throw invalidState('Set another scheme as default before archiving this one.');
  }
  try {
    await db.transaction(async (tx) => {
      if (input.isDefault === true) {
        await repo.clearDefaultGradingSchemes(tx, auth.school.id, id);
      }
      const updated = await repo.updateGradingScheme(tx, auth.school.id, id, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(),
      });
      if (!updated) throw notFound('Grading scheme not found.');
      if (bands) {
        await repo.replaceGradingBands(
          tx,
          auth.school.id,
          id,
          bandRows(auth.school.id, id, bands),
        );
      }

    });
    return toScheme(await requireScheme(auth.school.id, id));
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('A grading scheme with that name already exists.');
    throw error;
  }
}

export async function setDefaultGradingScheme(
  auth: AuthContext,
  id: string,
  meta: RequestMeta,
) {
  const existing = await requireScheme(auth.school.id, id);
  if (existing.status !== 'ACTIVE') throw invalidState('Only active schemes can be default.');
  await db.transaction(async (tx) => {
    await repo.clearDefaultGradingSchemes(tx, auth.school.id, id);
    await repo.updateGradingScheme(tx, auth.school.id, id, {
      isDefault: true,
      updatedAt: new Date(),
    });

  });
  return toScheme(await requireScheme(auth.school.id, id));
}

export { gradingSchemeBands };
