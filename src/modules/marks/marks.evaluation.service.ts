import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, type DbExecutor, type Tx } from '../../db/db.js';
import {
  marksheetEvaluationStatuses,
  marksSheets,
  type MarksheetEvaluationStatus,
  type MarksheetSubmittedEvaluation,
} from '../../db/schema/index.js';
import { notFound } from '../../shared/errors.js';

/**
 * One evaluation's lifecycle: draft → submitted → approved → completed.
 * REJECTED returns an evaluation to the submitter for correction. VERIFIED is
 * no longer an evaluation state, but legacy values are read as COMPLETED.
 */
export type EvaluationLifecycleStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'COMPLETED' | 'REJECTED';
type SheetStatus = (typeof marksSheets.$inferSelect)['status'];

const ACTIVE_STATUSES = new Set<string>([
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'COMPLETED',
  'REJECTED',
]);
const APPROVED_STATUSES = new Set<string>(['APPROVED', 'COMPLETED']);

export function asEvaluationStatus(value: string | null | undefined): EvaluationLifecycleStatus {
  if (value === 'VERIFIED') return 'COMPLETED';
  return value && ACTIVE_STATUSES.has(value) ? (value as EvaluationLifecycleStatus) : 'DRAFT';
}

export function isApprovedEvaluationStatus(value: string | null | undefined): boolean {
  return Boolean(value && APPROVED_STATUSES.has(value));
}

/** For older sheets without canonical rows, keep the compatibility status. */
export function deriveMarksheetStatus(
  statuses: Array<{ status: string }>,
  currentStatus: SheetStatus,
): SheetStatus {
  if (currentStatus === 'PUBLISHED') return 'PUBLISHED';
  if (statuses.length === 0) return currentStatus;
  if (statuses.some((row) => row.status === 'REJECTED')) return 'REJECTED';
  if (statuses.some((row) => row.status === 'SUBMITTED')) return 'SUBMITTED';
  // Sheet status stays VERIFIED for compatibility with publication and result
  // readiness rules; any approved evaluation satisfies that compatibility flag.
  if (statuses.some((row) => isApprovedEvaluationStatus(row.status))) return 'VERIFIED';
  return 'DRAFT';
}

export async function ensureEvaluationLifecycle(
  tx: DbExecutor,
  schoolId: string,
  marksheetId: string,
  componentIds: string[],
): Promise<MarksheetEvaluationStatus[]> {
  const existing = await tx
    .select()
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, schoolId),
        eq(marksheetEvaluationStatuses.marksheetId, marksheetId),
      ),
    );
  const present = new Set(existing.map((row) => row.assessmentComponentId));
  const missing = [...new Set(componentIds)].filter((componentId) => !present.has(componentId));
  if (missing.length === 0) return existing;
  await tx
    .insert(marksheetEvaluationStatuses)
    .values(
      missing.map((componentId) => ({
        schoolId,
        marksheetId,
        assessmentComponentId: componentId,
        status: 'DRAFT' as const,
      })),
    )
    .onConflictDoNothing();
  return tx
    .select()
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, schoolId),
        eq(marksheetEvaluationStatuses.marksheetId, marksheetId),
      ),
    );
}

/** Batch variant used when an examination creates many marksheets at once. */
export async function ensureEvaluationLifecyclesBatch(
  tx: DbExecutor,
  schoolId: string,
  rows: Array<{ marksheetId: string; componentIds: string[] }>,
): Promise<void> {
  const marksheetIds = [...new Set(rows.map((row) => row.marksheetId))];
  if (marksheetIds.length === 0) return;
  const existing = await tx
    .select({
      marksheetId: marksheetEvaluationStatuses.marksheetId,
      assessmentComponentId: marksheetEvaluationStatuses.assessmentComponentId,
    })
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, schoolId),
        inArray(marksheetEvaluationStatuses.marksheetId, marksheetIds),
      ),
    );
  const present = new Set(
    existing.map((row) => `${row.marksheetId}:${row.assessmentComponentId}`),
  );
  const values: Array<typeof marksheetEvaluationStatuses.$inferInsert> = [];
  for (const row of rows) {
    for (const componentId of new Set(row.componentIds)) {
      if (present.has(`${row.marksheetId}:${componentId}`)) continue;
      values.push({
        schoolId,
        marksheetId: row.marksheetId,
        assessmentComponentId: componentId,
        status: 'DRAFT' as const,
      });
    }
  }
  if (values.length > 0) {
    await tx.insert(marksheetEvaluationStatuses).values(values).onConflictDoNothing();
  }
}

export async function listEvaluationLifecycle(
  executor: DbExecutor,
  schoolId: string,
  marksheetId: string,
): Promise<MarksheetEvaluationStatus[]> {
  return executor
    .select()
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, schoolId),
        eq(marksheetEvaluationStatuses.marksheetId, marksheetId),
      ),
    )
    .orderBy(desc(marksheetEvaluationStatuses.updatedAt));
}

export async function listEvaluationLifecycleForSheets(
  schoolId: string,
  marksheetIds: string[],
): Promise<MarksheetEvaluationStatus[]> {
  if (marksheetIds.length === 0) return [];
  return db
    .select()
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, schoolId),
        inArray(marksheetEvaluationStatuses.marksheetId, marksheetIds),
      ),
    );
}

export function pendingSubmissionsFromStatuses(
  rows: MarksheetEvaluationStatus[],
): MarksheetSubmittedEvaluation[] {
  return rows
    .filter((row) => row.status === 'SUBMITTED')
    .map((row) => ({
      componentId: row.assessmentComponentId,
      ownerUserId: row.ownerUserId ?? '',
      submittedAt: row.submittedAt?.toISOString() ?? new Date(0).toISOString(),
      version: row.version,
    }));
}

/**
 * Rebuild the sheet-level cache after any evaluation transition. Callers pass
 * their own version/audit fields so an action increments the optimistic lock
 * exactly once.
 */
export async function syncMarksheetLifecycle(
  tx: Tx,
  schoolId: string,
  marksheetId: string,
  extra: Partial<typeof marksSheets.$inferInsert> = {},
): Promise<void> {
  const [sheet] = await tx
    .select()
    .from(marksSheets)
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.id, marksheetId)))
    .for('update');
  if (!sheet) throw notFound('Mark entry not found.');

  const statuses = await listEvaluationLifecycle(tx, schoolId, marksheetId);
  const derived = deriveMarksheetStatus(statuses, sheet.status);
  const patch: Partial<typeof marksSheets.$inferInsert> = {
    ...extra,
    status: derived,
    submittedEvaluations: pendingSubmissionsFromStatuses(statuses),
  };

  if (derived === 'REJECTED' && extra.rejectedAt === undefined) {
    const latest = statuses
      .filter((row) => row.status === 'REJECTED')
      .sort((a, b) => (b.rejectedAt?.getTime() ?? 0) - (a.rejectedAt?.getTime() ?? 0))[0];
    patch.rejectedAt = latest?.rejectedAt ?? new Date();
    patch.rejectedBy = latest?.rejectedBy ?? undefined;
    patch.rejectionReason = latest?.rejectionReason ?? null;
  } else if (derived !== 'REJECTED' && extra.rejectedAt === undefined) {
    patch.rejectedAt = null;
    patch.rejectedBy = null;
    patch.rejectionReason = null;
  }

  await tx
    .update(marksSheets)
    .set(patch)
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.id, marksheetId)));
}

export interface EvaluationTransition {
  schoolId: string;
  marksheetId: string;
  componentId: string;
  status: EvaluationLifecycleStatus;
  actorId: string;
  reason?: string | null;
}

/** Apply one evaluation-level transition and bump its own version. */
export async function transitionEvaluation(
  tx: Tx,
  input: EvaluationTransition,
): Promise<MarksheetEvaluationStatus> {
  const [current] = await tx
    .select()
    .from(marksheetEvaluationStatuses)
    .where(
      and(
        eq(marksheetEvaluationStatuses.schoolId, input.schoolId),
        eq(marksheetEvaluationStatuses.marksheetId, input.marksheetId),
        eq(marksheetEvaluationStatuses.assessmentComponentId, input.componentId),
      ),
    )
    .for('update');
  if (!current) {
    throw notFound('This evaluation is not part of the marksheet.');
  }
  const now = new Date();
  const patch: Partial<typeof marksheetEvaluationStatuses.$inferInsert> = {
    status: input.status,
    version: current.version + 1,
    updatedAt: now,
  };
  if (input.status === 'SUBMITTED') {
    patch.ownerUserId = input.actorId;
    patch.submittedAt = now;
    patch.rejectedAt = null;
    patch.rejectedBy = null;
    patch.rejectionReason = null;
    patch.reopenedAt = null;
    patch.reopenedBy = null;
    patch.reopenReason = null;
  } else if (input.status === 'APPROVED' || input.status === 'COMPLETED') {
    // Approval and completion are recorded on the same evaluation row. The
    // approval action completes by default, but callers can stop at APPROVED
    // and finalize later. Legacy verification fields are kept in sync for
    // older readers that still look for them.
    patch.approvedAt = current.approvedAt ?? now;
    patch.approvedBy = current.approvedBy ?? input.actorId;
    patch.verifiedAt = now;
    patch.verifiedBy = input.actorId;
    patch.ownerUserId = null;
    patch.submittedAt = null;
    patch.rejectedAt = null;
    patch.rejectedBy = null;
    patch.rejectionReason = null;
    if (input.status === 'COMPLETED') {
      patch.completedAt = now;
      patch.completedBy = input.actorId;
    }
  } else if (input.status === 'REJECTED') {
    // A returned evaluation is no longer approved or complete.
    patch.approvedAt = null;
    patch.approvedBy = null;
    patch.verifiedAt = null;
    patch.verifiedBy = null;
    patch.completedAt = null;
    patch.completedBy = null;
    patch.rejectedAt = now;
    patch.rejectedBy = input.actorId;
    patch.rejectionReason = input.reason ?? null;
  } else {
    // Re-drafting restarts the evaluation lifecycle from scratch. Stale
    // approval/completion timestamps would otherwise make a later
    // approval-without-completion look already completed.
    patch.approvedAt = null;
    patch.approvedBy = null;
    patch.verifiedAt = null;
    patch.verifiedBy = null;
    patch.completedAt = null;
    patch.completedBy = null;
    patch.ownerUserId = null;
    patch.submittedAt = null;
    patch.rejectedAt = null;
    patch.rejectedBy = null;
    patch.rejectionReason = null;
    patch.reopenedAt = now;
    patch.reopenedBy = input.actorId;
    patch.reopenReason = input.reason ?? null;
  }

  const [updated] = await tx
    .update(marksheetEvaluationStatuses)
    .set(patch)
    .where(eq(marksheetEvaluationStatuses.id, current.id))
    .returning();
  return updated!;
}
