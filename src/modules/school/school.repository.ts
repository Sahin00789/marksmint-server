import { and, eq, ne, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  gradingSchemeBands,
  gradingSchemes,
  schoolSettings,
  schools,
  type PublicDisclosure,
  type School,
} from '../../db/schema/index.js';

export const DEFAULT_PUBLIC_DISCLOSURE: PublicDisclosure = {
  showSubjectMarks: true,
  showComponents: false,
  showGrade: true,
  showRank: false,
  showResultStatus: true,
  showPublicationDate: true,
  showSchoolLogo: true,
  notice: null,
};

export const DEFAULT_GRADING_BANDS = [
  { grade: 'A+', min: '90.00', max: '100.00', point: '4.00', pass: true, order: 1 },
  { grade: 'A', min: '80.00', max: '90.00', point: '3.70', pass: true, order: 2 },
  { grade: 'B', min: '70.00', max: '80.00', point: '3.30', pass: true, order: 3 },
  { grade: 'C', min: '60.00', max: '70.00', point: '3.00', pass: true, order: 4 },
  { grade: 'D', min: '50.00', max: '60.00', point: '2.70', pass: true, order: 5 },
  { grade: 'E', min: '40.00', max: '50.00', point: '2.00', pass: true, order: 6 },
  { grade: 'F', min: '0.00', max: '40.00', point: '0.00', pass: false, order: 7 },
] as const;

export async function findSchoolBySlug(slug: string): Promise<School | null> {
  const rows = await db.select().from(schools).where(eq(schools.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findSchoolById(id: string): Promise<School | null> {
  const rows = await db.select().from(schools).where(eq(schools.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Finds the school that already owns this public identity. A branch-less school
 * occupies the bare name; a branched school occupies the `(name, branch)` pair.
 * Comparison is case-insensitive and trimmed, matching the uniqueness indexes.
 */
export async function findSchoolIdentityConflict(
  name: string,
  branchName: string | null,
  options: { excludeId?: string } = {},
): Promise<School | null> {
  const conditions = [sql`lower(btrim(${schools.name})) = ${name.trim().toLowerCase()}`];
  if (branchName) {
    conditions.push(
      sql`lower(btrim(${schools.branchName})) = ${branchName.trim().toLowerCase()}`,
    );
  }
  if (options.excludeId) conditions.push(ne(schools.id, options.excludeId));

  const rows = await db
    .select()
    .from(schools)
    .where(and(...conditions))
    .limit(1);
  return rows[0] ?? null;
}

export interface CreateSchoolInput {
  name: string;
  branchName: string | null;
  slug: string;
  email: string | null;
  timezone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  district: string;
  block: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface SeedDefaultsInput {
  schoolId: string;
  createdBy: string;
}

export async function createSchool(
  executor: DbExecutor,
  input: CreateSchoolInput,
): Promise<School> {
  const [school] = await executor
    .insert(schools)
    .values({
      name: input.name,
      branchName: input.branchName,
      slug: input.slug,
      email: input.email,
      timezone: input.timezone,
      addressLine1: input.addressLine1,
      addressLine2: input.addressLine2,
      city: input.city,
      district: input.district,
      block: input.block,
      state: input.state,
      postalCode: input.postalCode,
      country: input.country,
    })
    .returning();
  if (!school) throw new Error('Failed to create school');
  return school;
}

/**
 * Insert every default record a new tenant needs, inside the caller's
 * transaction. Registration must be all-or-nothing.
 */
export async function seedSchoolDefaults(
  executor: DbExecutor,
  seed: SeedDefaultsInput,
): Promise<void> {
  const schoolId = seed.schoolId;

  await executor.insert(schoolSettings).values({
    schoolId,
    publicDisclosure: DEFAULT_PUBLIC_DISCLOSURE,
  });

  const [scheme] = await executor
    .insert(gradingSchemes)
    .values({
      schoolId,
      name: 'Default Grading Scheme',
      version: 1,
      isDefault: true,
      status: 'ACTIVE',
      createdBy: seed.createdBy,
    })
    .returning();
  if (!scheme) throw new Error('Failed to create default grading scheme');

  await executor.insert(gradingSchemeBands).values(
    DEFAULT_GRADING_BANDS.map((band) => ({
      schoolId,
      gradingSchemeId: scheme.id,
      grade: band.grade,
      minPercentage: band.min,
      maxPercentage: band.max,
      gradePoint: band.point,
      isPass: band.pass,
      sortOrder: band.order,
    })),
  );
}
