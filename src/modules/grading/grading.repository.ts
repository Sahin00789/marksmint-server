import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  gradingSchemeBands,
  gradingSchemes,
  type GradingScheme,
  type GradingSchemeBand,
} from '../../db/schema/index.js';

export async function listGradingSchemes(
  schoolId: string,
  status?: 'ACTIVE' | 'ARCHIVED',
): Promise<Array<GradingScheme & { bands: GradingSchemeBand[] }>> {
  const conditions = [eq(gradingSchemes.schoolId, schoolId)];
  if (status) conditions.push(eq(gradingSchemes.status, status));
  const schemes = await db
    .select()
    .from(gradingSchemes)
    .where(and(...conditions))
    .orderBy(desc(gradingSchemes.isDefault), desc(gradingSchemes.createdAt));
  if (schemes.length === 0) return [];
  const bands = await db
    .select()
    .from(gradingSchemeBands)
    .where(
      and(
        eq(gradingSchemeBands.schoolId, schoolId),
        inArray(
          gradingSchemeBands.gradingSchemeId,
          schemes.map((row) => row.id),
        ),
      ),
    )
    .orderBy(asc(gradingSchemeBands.sortOrder));
  return schemes.map((scheme) => ({
    ...scheme,
    bands: bands.filter((band) => band.gradingSchemeId === scheme.id),
  }));
}

export async function findGradingScheme(
  schoolId: string,
  id: string,
): Promise<(GradingScheme & { bands: GradingSchemeBand[] }) | null> {
  const [scheme] = await db
    .select()
    .from(gradingSchemes)
    .where(and(eq(gradingSchemes.schoolId, schoolId), eq(gradingSchemes.id, id)))
    .limit(1);
  if (!scheme) return null;
  const bands = await db
    .select()
    .from(gradingSchemeBands)
    .where(
      and(
        eq(gradingSchemeBands.schoolId, schoolId),
        eq(gradingSchemeBands.gradingSchemeId, id),
      ),
    )
    .orderBy(asc(gradingSchemeBands.sortOrder));
  return { ...scheme, bands };
}

export async function insertGradingScheme(
  executor: DbExecutor,
  values: typeof gradingSchemes.$inferInsert,
): Promise<GradingScheme> {
  const [row] = await executor.insert(gradingSchemes).values(values).returning();
  if (!row) throw new Error('Failed to create grading scheme');
  return row;
}

export async function updateGradingScheme(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof gradingSchemes.$inferInsert>,
): Promise<GradingScheme | null> {
  const [row] = await executor
    .update(gradingSchemes)
    .set(values)
    .where(and(eq(gradingSchemes.schoolId, schoolId), eq(gradingSchemes.id, id)))
    .returning();
  return row ?? null;
}

export async function replaceGradingBands(
  executor: DbExecutor,
  schoolId: string,
  schemeId: string,
  bands: Array<typeof gradingSchemeBands.$inferInsert>,
): Promise<void> {
  await executor
    .delete(gradingSchemeBands)
    .where(
      and(
        eq(gradingSchemeBands.schoolId, schoolId),
        eq(gradingSchemeBands.gradingSchemeId, schemeId),
      ),
    );
  if (bands.length > 0) await executor.insert(gradingSchemeBands).values(bands);
}

export async function clearDefaultGradingSchemes(
  executor: DbExecutor,
  schoolId: string,
  exceptId?: string,
): Promise<void> {
  const conditions = [eq(gradingSchemes.schoolId, schoolId), eq(gradingSchemes.isDefault, true)];
  if (exceptId) conditions.push(ne(gradingSchemes.id, exceptId));
  await executor
    .update(gradingSchemes)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(and(...conditions));
}


