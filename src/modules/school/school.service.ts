import { eq } from 'drizzle-orm';
import { db, sqlClient } from '../../db/db.js';
import { schoolSettings, schools, type School } from '../../db/schema/index.js';
import {
  deleteImageFromCloudinary,
  uploadSchoolLogoToCloudinary,
} from '../../shared/cloudinary.js';
import { emailNotVerified, invalidState, notFound, validationError } from '../../shared/errors.js';
import { uniqueViolationConstraint } from '../../shared/database.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { invalidatePublicResultsCache } from '../../shared/public-results-cache.js';
import { findSchoolById, findSchoolIdentityConflict } from './school.repository.js';
import {
  isSchoolIdentityIndex,
  normalizeSchoolBranch,
  schoolIdentityDuplicate,
} from './school.identity.js';
import type { updateSchoolBodySchema, updateSettingsBodySchema } from './school.schemas.js';
import type { z } from 'zod';

type UpdateSchoolInput = z.infer<typeof updateSchoolBodySchema>;
type UpdateSettingsInput = z.infer<typeof updateSettingsBodySchema>;
type UpdateSchoolLogoInput = z.infer<typeof import('./school.schemas.js').updateSchoolLogoBodySchema>;

export function toSchoolProfile(school: School) {
  return {
    id: school.id,
    name: school.name,
    slug: school.slug,
    motto: school.motto,
    // Existing rows have NULL; empty strings are normalized to NULL on write.
    branchName: school.branchName?.trim() || null,
    logoUrl: school.logoDataUrl,
    trustName: school.trustName,
    affiliatedBoard: school.affiliatedBoard,
    registrationNumber: school.registrationNumber,
    udiseCode: school.udiseCode,
    addressLine1: school.addressLine1,
    addressLine2: school.addressLine2,
    city: school.city,
    district: school.district,
    block: school.block,
    state: school.state,
    postalCode: school.postalCode,
    country: school.country,
    phone: school.phone,
    email: school.email,
    website: school.website,
    timezone: school.timezone,
    status: school.status,
  };
}

export async function getSchool(auth: AuthContext) {
  const school = await findSchoolById(auth.school.id);
  if (!school) throw notFound('School not found.');
  return toSchoolProfile(school);
}

interface PreparedLogo {
  url: string | null;
  publicId: string | null;
  /** Set only when a new remote asset was written and should be cleaned up on failure. */
  uploadedPublicId: string | null;
  /** Set when the previous remote asset should be deleted after a successful save. */
  obsoletePublicId: string | null;
}

async function prepareSchoolLogo(
  existing: School,
  incoming: string | null | undefined,
): Promise<PreparedLogo | null> {
  if (incoming === undefined || incoming === existing.logoDataUrl) return null;
  if (incoming === null) {
    return {
      url: null,
      publicId: null,
      uploadedPublicId: null,
      obsoletePublicId: existing.logoPublicId,
    };
  }
  if (!incoming.startsWith('data:image/')) {
    throw validationError('Upload a new logo or remove the saved one.');
  }

  const asset = await uploadSchoolLogoToCloudinary(incoming, existing.id);
  const publicIdChanged = asset.publicId !== existing.logoPublicId;
  return {
    url: asset.url,
    publicId: asset.publicId,
    uploadedPublicId: publicIdChanged ? asset.publicId : null,
    obsoletePublicId: publicIdChanged ? existing.logoPublicId : null,
  };
}

export async function updateSchool(
  auth: AuthContext,
  patch: UpdateSchoolInput,
  meta: RequestMeta,
) {
  const existing = await findSchoolById(auth.school.id);
  if (!existing) throw notFound('School not found.');

  if (
    patch.timezone !== undefined &&
    patch.timezone !== existing.timezone &&
    auth.user.emailVerifiedAt === null
  ) {
    throw emailNotVerified();
  }

  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'logoDataUrl' || value === undefined) continue;
    values[key] = value === '' ? null : value;
  }

  // Same name is allowed only when a branch name tells the schools apart.
  // Check when the branch is added, changed or cleared; the uniqueness indexes
  // remain the final arbiter for any identity change.
  const nextBranch =
    patch.branchName !== undefined
      ? normalizeSchoolBranch(patch.branchName)
      : normalizeSchoolBranch(existing.branchName);
  if (
    patch.branchName !== undefined &&
    (await findSchoolIdentityConflict(patch.name ?? existing.name, nextBranch, {
      excludeId: existing.id,
    }))
  ) {
    throw schoolIdentityDuplicate(nextBranch);
  }

  let updated: School | undefined;
  let logo: PreparedLogo | null = null;

  try {
    logo = await prepareSchoolLogo(existing, patch.logoDataUrl);
    if (logo) {
      values.logoDataUrl = logo.url;
      values.logoPublicId = logo.publicId;
    }

    if (Object.keys(values).length === 0) {
      return toSchoolProfile(existing);
    }

    [updated] = await db
      .update(schools)
      .set(values as unknown as Partial<typeof schools.$inferInsert>)
      .where(eq(schools.id, auth.school.id))
      .returning();
    if (!updated) throw notFound('School not found.');
  } catch (error) {
    if (logo?.uploadedPublicId) {
      await deleteImageFromCloudinary(logo.uploadedPublicId);
    }
    // Two requests can pass the pre-check at the same time; the index is the
    // final arbiter and should still read as a duplicate, not a server error.
    if (isSchoolIdentityIndex(uniqueViolationConstraint(error))) {
      throw schoolIdentityDuplicate(nextBranch);
    }
    throw error;
  }

  if (logo?.obsoletePublicId) {
    await deleteImageFromCloudinary(logo.obsoletePublicId);
  }

  // The public directory embeds the school name, address and logo.
  await invalidatePublicResultsCache();
  return toSchoolProfile(updated);
}

export async function updateSchoolLogo(
  auth: AuthContext,
  input: UpdateSchoolLogoInput,
  meta: RequestMeta,
) {
  const existing = await findSchoolById(auth.school.id);
  if (!existing) throw notFound('School not found.');

  const logo = await prepareSchoolLogo(existing, input.logoDataUrl);
  if (!logo) return toSchoolProfile(existing);

  let updated: School | undefined;
  try {
    [updated] = await db
      .update(schools)
      .set({ logoDataUrl: logo.url, logoPublicId: logo.publicId })
      .where(eq(schools.id, auth.school.id))
      .returning();
    if (!updated) throw notFound('School not found.');
  } catch (error) {
    if (logo.uploadedPublicId) {
      await deleteImageFromCloudinary(logo.uploadedPublicId);
    }
    throw error;
  }

  if (logo.obsoletePublicId) {
    await deleteImageFromCloudinary(logo.obsoletePublicId);
  }

  await invalidatePublicResultsCache();
  return toSchoolProfile(updated);
}

async function loadSettingsRow(schoolId: string) {
  const [row] = await db
    .select()
    .from(schoolSettings)
    .where(eq(schoolSettings.schoolId, schoolId))
    .limit(1);
  if (!row) throw notFound('School settings not found.');
  return row;
}

function toSettingsResponse(row: Awaited<ReturnType<typeof loadSettingsRow>>) {
  return {
    publicDisclosure: row.publicDisclosure,
    allowTeacherMarksImport: row.allowTeacherMarksImport,
    publicResultsEnabled: row.publicResultsEnabled,
    marksAutosaveEnabled: row.marksAutosaveEnabled,
  };
}

export async function getSettings(auth: AuthContext) {
  return toSettingsResponse(await loadSettingsRow(auth.school.id));
}

/**
 * Enabling the public portal needs a verified email and at least one active
 * publication. Until the publication tables exist in a later stage, the
 * existence check returns zero and the action is blocked.
 */
async function countPublishedResults(schoolId: string): Promise<number> {
  const table = await sqlClient<{ name: string | null }[]>`
    select to_regclass('public.result_publications') as name
  `;
  if (!table[0]?.name) return 0;
  const [row] = await sqlClient<{ count: number }[]>`
    select count(*)::int as count
    from result_publications
    where school_id = ${schoolId} and status = 'PUBLISHED'
  `;
  return row?.count ?? 0;
}

export async function updateSettings(
  auth: AuthContext,
  patch: UpdateSettingsInput,
  meta: RequestMeta,
) {
  const existing = await loadSettingsRow(auth.school.id);

  if (patch.publicResultsEnabled === true && !existing.publicResultsEnabled) {
    if (auth.user.emailVerifiedAt === null) throw emailNotVerified();
    if ((await countPublishedResults(auth.school.id)) === 0) {
      throw invalidState('Publish at least one result before enabling the public portal.');
    }
  }

  const values: Partial<typeof schoolSettings.$inferInsert> = {
    updatedBy: auth.user.id,
    ...(patch.publicDisclosure !== undefined ? { publicDisclosure: patch.publicDisclosure } : {}),
    ...(patch.allowTeacherMarksImport !== undefined
      ? { allowTeacherMarksImport: patch.allowTeacherMarksImport }
      : {}),
    ...(patch.publicResultsEnabled !== undefined
      ? { publicResultsEnabled: patch.publicResultsEnabled }
      : {}),
    ...(patch.marksAutosaveEnabled !== undefined
      ? { marksAutosaveEnabled: patch.marksAutosaveEnabled }
      : {}),
  };

  const [updated] = await db
    .update(schoolSettings)
    .set(values)
    .where(eq(schoolSettings.schoolId, auth.school.id))
    .returning();
  if (!updated) throw notFound('School settings not found.');

  // Visibility toggles and disclosure flags are read from the public cache.
  await invalidatePublicResultsCache();
  return toSettingsResponse(updated);
}
