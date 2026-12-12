import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type DbExecutor, type Tx } from '../../db/db.js';
import {
  assessmentComponents,
  examSubjectConfigurations,
  marksUpdateRequests,
  marksheetEvaluationStatuses,
  marksSheets,
  studentMarkComponentDrafts,
  studentMarkComponents,
  studentMarkDrafts,
  studentMarks,
  users,
  type MarksComponentStatus,
  type MarksEntryComponentStatus,
  type MarksheetSubmittedEvaluation,
  type ProposedMarksEntry,
} from '../../db/schema/index.js';
import {
  addDuplicateErrors,
  dataOf,
  parseRowsWithSchema,
  rejectOnRowErrors,
  type BulkImportResult,
  type ImportRowError,
} from '../../shared/bulk-import.js';
import {
  AppError,
  forbidden,
  invalidState,
  notFound,
  validationError,
  versionConflict,
} from '../../shared/errors.js';
import { meta as pageMeta, parsePagination } from '../../shared/pagination.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext, UserRole } from '../auth/auth.types.js';
import * as examRepo from '../examinations/examinations.repository.js';
import * as repo from './marks.repository.js';
import * as lifecycle from './marks.evaluation.service.js';
import { teacherMarksImportErrors } from './marks-import-policy.js';
import {
  marksImportRowSchema,
  type CorrectInput,
  type EntryInput,
  type MarksEntrySource,
  type MarksImportBody,
  type MarksImportRow,
  type UpdateEntriesInput,
} from './marks.schemas.js';

function numberValue(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function moneyValue(value: string | null | undefined): number {
  return numberValue(value) ?? 0;
}

function formatMoney(value: number): string {
  return value.toFixed(2);
}

/** Subject full marks are derived from the evaluation-level component maxima. */
function fullMarksFromComponents(components: Array<{ maxMarks: string | null }>): number {
  return components.reduce((total, component) => total + moneyValue(component.maxMarks), 0);
}

function normalizeScheduleTime(value: string): string {
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  return trimmed;
}

function formatScheduleTime(value: string): string {
  const trimmed = value.trim();
  return /^\d{2}:\d{2}:\d{2}$/.test(trimmed) ? trimmed.slice(0, 5) : trimmed;
}

type ScheduleRow = {
  examDate: string | null;
  startTime: string | null;
  endTime: string | null;
};

interface MarksEntryWindowState {
  start: Date | null;
  end: Date | null;
  allowed: boolean;
  beforeStart: boolean;
  afterEnd: boolean;
  reason?: string;
}

/**
 * Marks entry opens on the exam date at the exam's end time (marking cannot
 * begin before the paper is over). The closing date/time comes from the
 * evaluation's own marks entry deadline when provided, otherwise the older
 * config-level deadline is used; without either, the window stays open-ended.
 */
function computeMarksEntryWindow(
  evaluations: ScheduleRow[],
  marksEntryEndAt: Date | string | null | undefined,
  evaluationDeadline?: Date | string | null,
): MarksEntryWindowState {
  const scheduled = evaluations.filter(
    (item) => item.examDate && item.startTime && item.endTime,
  );
  let examDate: string | null = null;
  let endTime: string | null = null;
  let start: Date | null = null;
  if (scheduled.length > 0) {
    examDate = scheduled.reduce(
      (latest, item) => (item.examDate! > latest ? item.examDate! : latest),
      scheduled[0]!.examDate!,
    );
    endTime = scheduled.reduce(
      (latest, item) => (item.endTime! > latest ? item.endTime! : latest),
      scheduled[0]!.endTime!,
    );
    const candidate = new Date(`${examDate}T${normalizeScheduleTime(endTime)}`);
    if (!Number.isNaN(candidate.getTime())) start = candidate;
  }

  const effectiveEnd = evaluationDeadline !== undefined ? evaluationDeadline : marksEntryEndAt;
  const parsedEnd = effectiveEnd ? new Date(effectiveEnd) : null;
  const end = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
  const now = new Date();
  const beforeStart = start !== null && now < start;
  const afterEnd = end !== null && now > end;
  let reason: string | undefined;
  if (beforeStart && examDate && endTime) {
    reason = `Marks entry opens on ${examDate} at ${formatScheduleTime(endTime)}.`;
  } else if (afterEnd && end) {
    reason = `Marks entry closed on ${end.toLocaleString()}.`;
  }
  return { start, end, allowed: !beforeStart && !afterEnd, beforeStart, afterEnd, reason };
}

type Header = NonNullable<Awaited<ReturnType<typeof examRepo.findMarksheetHeader>>>;
type EntryChange = {
  studentMarkId: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};

function entryWindowState(header: Header, componentId?: string | null) {
  const selectedEvaluation = header.evaluations.find(
    (component) => component.id === (componentId ?? header.marksheet.assessmentComponentId),
  );
  return computeMarksEntryWindow(
    header.evaluations,
    header.config.marksEntryEndAt,
    selectedEvaluation?.marksEntryDeadline,
  );
}

/** Evaluation-level submissions that are still awaiting acceptance. */
function pendingEvaluations(
  _header: Header,
  marksheet: Header['marksheet'] = _header.marksheet,
): MarksheetSubmittedEvaluation[] {
  // The cache is rebuilt from marksheet_evaluation_statuses after every
  // lifecycle transition, so it is the stable review snapshot for callers.
  return Array.isArray(marksheet.submittedEvaluations) ? marksheet.submittedEvaluations : [];
}

function assertGlobalEntryAllowed(header: Header): string | null {
  if (header.examStatus === 'LOCKED') {
    return 'Results are published. Unpublish them from the Results page to edit marks.';
  }
  if (header.config.status !== 'ACTIVE') {
    return 'This subject is not active for the examination.';
  }
  return null;
}

type EditableState = {
  editable: boolean;
  editableReason: string | undefined;
  correctionAllowed: boolean;
};

const notEditable = (reason: string | undefined, correctionAllowed = false): EditableState => ({
  editable: false,
  editableReason: reason,
  correctionAllowed,
});

/**
 * Editability for one evaluation. The sheet-level status is only a derived
 * cache; the canonical answer comes from the evaluation lifecycle row.
 */
async function editableState(
  header: Header,
  componentId?: string | null,
  preloadedLifecycle?: Awaited<ReturnType<typeof lifecycle.listEvaluationLifecycle>>,
): Promise<EditableState> {
  const globalReason = assertGlobalEntryAllowed(header);
  if (globalReason) return notEditable(globalReason);

  const statuses =
    preloadedLifecycle ??
    (await lifecycle.listEvaluationLifecycle(db, header.marksheet.schoolId, header.marksheet.id));
  const target = componentId
    ? statuses.find((row) => row.assessmentComponentId === componentId)
    : undefined;
  const status = target
    ? lifecycle.asEvaluationStatus(target.status)
    : lifecycle.asEvaluationStatus(header.marksheet.status);

  if (status === 'SUBMITTED') {
    return notEditable('This evaluation is awaiting approval and cannot be edited.');
  }
  if (lifecycle.isApprovedEvaluationStatus(status)) {
    const window = entryWindowState(header, componentId);
    if (window.beforeStart) return notEditable(window.reason);
    return notEditable('Approved marks can only be changed after re-drafting.', true);
  }

  const window = entryWindowState(header, componentId);
  if (!window.allowed) return notEditable(window.reason);
  return { editable: true, editableReason: undefined, correctionAllowed: false };
}

async function assertTeacherAccess(auth: AuthContext, header: Header) {
  if (auth.user.role !== 'TEACHER') return;
  const authorized = await examRepo.isExamTeacherAuthorized(
    auth.user.schoolId,
    auth.user.id,
    header.marksheet.id,
  );
  if (!authorized) {
    throw forbidden('You are not authorized to access this mark.');
  }
}

async function requireHeader(auth: AuthContext, id: string) {
  const header = await examRepo.findMarksheetHeader(auth.user.schoolId, id);
  if (!header) throw notFound('Mark entry not found.');
  await assertTeacherAccess(auth, header);
  return header;
}

async function materializeRows(tx: DbExecutor, header: Header, ownerUserId: string) {
  await lifecycle.ensureEvaluationLifecycle(
    tx,
    header.marksheet.schoolId,
    header.marksheet.id,
    header.evaluations.map((component) => component.id),
  );
  const rows = await examRepo.listEligibleStudents(
    header.marksheet.schoolId,
    header.academicYearId,
    header.classId,
    header.config.subjectId,
    header.config.isOptional,
  );
  const existing = await tx
    .select({ studentId: studentMarkDrafts.studentId })
    .from(studentMarkDrafts)
    .where(
      and(
        eq(studentMarkDrafts.schoolId, header.marksheet.schoolId),
        eq(studentMarkDrafts.marksSheetId, header.marksheet.id),
        eq(studentMarkDrafts.ownerUserId, ownerUserId),
      ),
    );
  const existingIds = new Set(existing.map((row) => row.studentId));
  const missing = rows.filter((row) => !existingIds.has(row.studentId));
  if (missing.length > 0) {
    await tx
      .insert(studentMarkDrafts)
      .values(
        missing.map((row) => ({
          schoolId: header.marksheet.schoolId,
          marksSheetId: header.marksheet.id,
          ownerUserId,
          studentId: row.studentId,
        })),
      )
      .onConflictDoNothing();
  }
  return rows.length;
}

type DraftSnapshot = {
  rows: Array<typeof studentMarkDrafts.$inferSelect>;
  components: Array<typeof studentMarkComponentDrafts.$inferSelect>;
};

async function readDraftSnapshot(
  tx: Tx,
  schoolId: string,
  marksheetId: string,
  ownerUserId: string,
): Promise<DraftSnapshot> {
  const rows = await tx
    .select()
    .from(studentMarkDrafts)
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(studentMarkDrafts.marksSheetId, marksheetId),
        eq(studentMarkDrafts.ownerUserId, ownerUserId),
      ),
    );
  const components =
    rows.length === 0
      ? []
      : await tx
          .select()
          .from(studentMarkComponentDrafts)
          .where(
            and(
              eq(studentMarkComponentDrafts.schoolId, schoolId),
              inArray(
                studentMarkComponentDrafts.studentMarkId,
                rows.map((row) => row.id),
              ),
            ),
          );
  return { rows, components };
}

async function clearDrafts(
  tx: Tx,
  schoolId: string,
  marksheetId: string,
  ownerUserId: string,
  existing?: DraftSnapshot,
) {
  const data = existing ?? (await readDraftSnapshot(tx, schoolId, marksheetId, ownerUserId));
  if (data.components.length > 0) {
    await tx
      .delete(studentMarkComponentDrafts)
      .where(
        and(
          eq(studentMarkComponentDrafts.schoolId, schoolId),
          inArray(
            studentMarkComponentDrafts.id,
            data.components.map((component) => component.id),
          ),
        ),
      );
  }
  if (data.rows.length > 0) {
    await tx
      .delete(studentMarkDrafts)
      .where(
        and(
          eq(studentMarkDrafts.schoolId, schoolId),
          inArray(
            studentMarkDrafts.id,
            data.rows.map((row) => row.id),
          ),
        ),
      );
  }
  return data;
}

/**
 * Remove only the accepted evaluation values from an owner's draft. Other
 * evaluations the owner continued drafting stay private and editable.
 */
async function clearSubmittedComponents(
  tx: Tx,
  schoolId: string,
  marksheetId: string,
  ownerUserId: string,
  componentIds: string[],
) {
  if (componentIds.length === 0) return;
  const draft = await readDraftSnapshot(tx, schoolId, marksheetId, ownerUserId);
  const target = new Set(componentIds);
  const removed = draft.components.filter((component) => target.has(component.assessmentComponentId));
  if (removed.length > 0) {
    await tx
      .delete(studentMarkComponentDrafts)
      .where(
        and(
          eq(studentMarkComponentDrafts.schoolId, schoolId),
          inArray(studentMarkComponentDrafts.id, removed.map((component) => component.id)),
        ),
      );
  }
  const now = new Date();
  const updates = draft.rows.map((row) => {
    const remaining = draft.components.filter(
      (component) =>
        component.studentMarkId === row.id && !target.has(component.assessmentComponentId),
    );
    const summary = summarizeDraftRow(row, remaining);
    return {
      id: row.id,
      status: summary.status,
      totalObtained: summary.total === null ? null : formatMoney(summary.total),
    };
  });
  if (updates.length > 0) {
    const values = sql.join(
      updates.map(
        (u) => sql`(${u.id}::uuid, ${u.status}::mark_entry_status, ${u.totalObtained}::numeric)`,
      ),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE student_mark_drafts AS d
      SET status = v.status,
          total_obtained = v.total_obtained,
          updated_at = ${now.toISOString()}::timestamptz
      FROM (VALUES ${values}) AS v(id, status, total_obtained)
      WHERE d.school_id = ${schoolId} AND d.id = v.id
    `);
  }
}

/**
 * Promote one owner's submitted draft into the shared accepted marks tables.
 * Only evaluations resolved in the submitted draft overwrite accepted values;
 * an evaluation-only submission leaves the other evaluations untouched.
 */
async function promoteDrafts(
  tx: Tx,
  schoolId: string,
  marksheetId: string,
  ownerUserId: string,
  actorId: string,
  now: Date,
  componentIds?: Set<string>,
) {
  const draft = await readDraftSnapshot(tx, schoolId, marksheetId, ownerUserId);
  const acceptedRows = await tx
    .select()
    .from(studentMarks)
    .where(and(eq(studentMarks.schoolId, schoolId), eq(studentMarks.marksSheetId, marksheetId)));
  const acceptedByStudent = new Map(acceptedRows.map((row) => [row.studentId, row]));
  const acceptedComponents =
    acceptedRows.length === 0
      ? []
      : await tx
          .select()
          .from(studentMarkComponents)
          .where(
            and(
              eq(studentMarkComponents.schoolId, schoolId),
              inArray(studentMarkComponents.studentMarkId, acceptedRows.map((row) => row.id)),
            ),
          );
  const acceptedComponentsByMarkId = new Map<string, typeof acceptedComponents>();
  for (const component of acceptedComponents) {
    if (!acceptedComponentsByMarkId.has(component.studentMarkId)) {
      acceptedComponentsByMarkId.set(component.studentMarkId, []);
    }
    acceptedComponentsByMarkId.get(component.studentMarkId)!.push(component);
  }

  const promotionRows: Array<{
    studentId: string;
    status: 'PRESENT' | 'ABSENT' | 'EXEMPTED' | 'NOT_ENTERED';
    totalObtained: string | null;
    note: string | null;
    lastUpdatedSource: (typeof studentMarks.$inferInsert)['lastUpdatedSource'];
    enteredBy: string | null;
    enteredAt: Date | null;
    components: Array<{
      assessmentComponentId: string;
      status: 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED';
      obtainedMarks: string | null;
      lastUpdatedSource: (typeof studentMarkComponents.$inferInsert)['lastUpdatedSource'];
    }>;
  }> = [];

  for (const row of draft.rows) {
    const submittedComponents = draft.components.filter(
      (component) =>
        component.studentMarkId === row.id &&
        (!componentIds || componentIds.has(component.assessmentComponentId)) &&
        resolvedDraftStatus(component.status, component.obtainedMarks, row.status) !== 'NOT_ENTERED',
    );
    if (submittedComponents.length === 0) {
      throw new AppError('RESULT_INCOMPLETE', 422, 'Every eligible student must have a resolved mark.', {
        studentMarkIds: [row.id],
        count: 1,
      });
    }

    const prior = acceptedByStudent.get(row.studentId);
    const merged = new Map<string, ComponentStatusView>();
    for (const component of acceptedComponentsByMarkId.get(prior?.id ?? '') ?? []) {
      merged.set(component.assessmentComponentId, component);
    }
    for (const component of submittedComponents) {
      merged.set(component.assessmentComponentId, component);
    }
    const summary = summarizeDraftRow(row, [...merged.values()]);

    promotionRows.push({
      studentId: row.studentId,
      status: summary.status,
      totalObtained: summary.total === null ? null : formatMoney(summary.total),
      note: row.note,
      lastUpdatedSource: row.lastUpdatedSource,
      enteredBy: row.enteredBy ?? actorId,
      enteredAt: row.enteredAt ?? now,
      components: submittedComponents.map((component) => ({
        assessmentComponentId: component.assessmentComponentId,
        status: component.status as 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED',
        obtainedMarks: component.obtainedMarks,
        lastUpdatedSource: component.lastUpdatedSource,
      })),
    });
  }

  if (promotionRows.length > 0) {
    const acceptedRows = await tx
      .insert(studentMarks)
      .values(
        promotionRows.map((row) => ({
          schoolId,
          marksSheetId: marksheetId,
          studentId: row.studentId,
          status: row.status,
          totalObtained: row.totalObtained,
          note: row.note,
          lastUpdatedSource: row.lastUpdatedSource,
          enteredBy: row.enteredBy,
          enteredAt: row.enteredAt,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [studentMarks.schoolId, studentMarks.marksSheetId, studentMarks.studentId],
        set: {
          status: sql`excluded.status`,
          totalObtained: sql`excluded.total_obtained`,
          note: sql`excluded.note`,
          lastUpdatedSource: sql`excluded.last_updated_source`,
          enteredBy: sql`excluded.entered_by`,
          enteredAt: sql`excluded.entered_at`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning({ id: studentMarks.id, studentId: studentMarks.studentId });

    const acceptedIdByStudentId = new Map(acceptedRows.map((row) => [row.studentId, row.id]));
    const componentUpserts = promotionRows.flatMap((row) => {
      const acceptedId = acceptedIdByStudentId.get(row.studentId);
      if (!acceptedId) throw new Error('Failed to promote draft mark row.');
      return row.components.map((component) => ({
        schoolId,
        studentMarkId: acceptedId,
        assessmentComponentId: component.assessmentComponentId,
        status: component.status,
        obtainedMarks: component.obtainedMarks,
        lastUpdatedSource: component.lastUpdatedSource,
        updatedAt: now,
      }));
    });

    const chunkSize = 500;
    for (let i = 0; i < componentUpserts.length; i += chunkSize) {
      const chunk = componentUpserts.slice(i, i + chunkSize);
      await tx
        .insert(studentMarkComponents)
        .values(chunk)
        .onConflictDoUpdate({
          target: [
            studentMarkComponents.schoolId,
            studentMarkComponents.studentMarkId,
            studentMarkComponents.assessmentComponentId,
          ],
          set: {
            status: sql`excluded.status`,
            obtainedMarks: sql`excluded.obtained_marks`,
            lastUpdatedSource: sql`excluded.last_updated_source`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
  }
  await clearSubmittedComponents(
    tx,
    schoolId,
    marksheetId,
    ownerUserId,
    componentIds ? [...componentIds] : draft.components.map((component) => component.assessmentComponentId),
  );
  return draft;
}

/**
 * Start a new private draft from the shared accepted marks. Used when a
 * verified marksheet is re-opened, so untouched students/evaluations keep
 * their approved values and a partial spreadsheet import cannot clear them.
 */
async function seedDraftsFromAccepted(
  tx: Tx,
  header: Header,
  ownerUserId: string,
  componentIds?: string[],
): Promise<void> {
  const schoolId = header.marksheet.schoolId;
  const marksheetId = header.marksheet.id;
  const existing = await readDraftSnapshot(tx, schoolId, marksheetId, ownerUserId);
  if (existing.rows.length > 0 || existing.components.length > 0) {
    await clearDrafts(tx, schoolId, marksheetId, ownerUserId, existing);
  }
  await materializeRows(tx, header, ownerUserId);

  const drafts = await tx
    .select({ id: studentMarkDrafts.id, studentId: studentMarkDrafts.studentId })
    .from(studentMarkDrafts)
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(studentMarkDrafts.marksSheetId, marksheetId),
        eq(studentMarkDrafts.ownerUserId, ownerUserId),
      ),
    );
  const draftByStudent = new Map(drafts.map((row) => [row.studentId, row.id]));
  if (draftByStudent.size === 0) return;

  const acceptedRows = await tx
    .select()
    .from(studentMarks)
    .where(and(eq(studentMarks.schoolId, schoolId), eq(studentMarks.marksSheetId, marksheetId)));
  const usableRows = acceptedRows.filter((row) => draftByStudent.has(row.studentId));
  if (usableRows.length === 0) return;

  const acceptedComponents = await tx
    .select()
    .from(studentMarkComponents)
    .where(
      and(
        eq(studentMarkComponents.schoolId, schoolId),
        inArray(studentMarkComponents.studentMarkId, usableRows.map((row) => row.id)),
        ...(componentIds
          ? [inArray(studentMarkComponents.assessmentComponentId, componentIds)]
          : []),
      ),
    );
  const acceptedByMarkId = new Map(usableRows.map((row) => [row.id, row]));
  const now = new Date();

  if (usableRows.length > 0) {
    const updates = usableRows.map((accepted) => ({
      id: draftByStudent.get(accepted.studentId)!,
      status: accepted.status,
      totalObtained: accepted.totalObtained,
      note: accepted.note,
      lastUpdatedSource: accepted.lastUpdatedSource,
      enteredBy: accepted.enteredBy,
      enteredAt: accepted.enteredAt,
    }));
    const values = sql.join(
      updates.map(
        (update) =>
          sql`(${update.id}::uuid, ${update.status}::mark_entry_status, ${update.totalObtained}::numeric, ${update.note}::text, ${update.lastUpdatedSource}::marks_entry_source, ${update.enteredBy}::uuid, ${update.enteredAt?.toISOString() ?? null}::timestamptz, ${now.toISOString()}::timestamptz)`,
      ),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE student_mark_drafts AS d
      SET status = v.status,
          total_obtained = v.total_obtained,
          note = v.note,
          last_updated_source = v.last_updated_source,
          entered_by = v.entered_by,
          entered_at = v.entered_at,
          updated_at = v.updated_at
      FROM (VALUES ${values}) AS v(id, status, total_obtained, note, last_updated_source, entered_by, entered_at, updated_at)
      WHERE d.school_id = ${schoolId} AND d.id = v.id
    `);
  }

  const componentValues = acceptedComponents.flatMap((component) => {
    const accepted = acceptedByMarkId.get(component.studentMarkId);
    const draftId = accepted ? draftByStudent.get(accepted.studentId) : undefined;
    if (!draftId) return [];
    return [
      {
        schoolId,
        studentMarkId: draftId,
        assessmentComponentId: component.assessmentComponentId,
        status: component.status,
        obtainedMarks: component.obtainedMarks,
        lastUpdatedSource: component.lastUpdatedSource,
        updatedAt: now,
      },
    ];
  });
  if (componentValues.length > 0) {
    await tx.insert(studentMarkComponentDrafts).values(componentValues).onConflictDoNothing();
  }
}

type MarkRowSource = Awaited<ReturnType<typeof examRepo.listMarksheetRows>>[number]
  | Awaited<ReturnType<typeof examRepo.listMarksheetDraftRows>>[number];

function snapshot(
  mark: typeof studentMarks.$inferSelect,
  components: Array<{
    componentId: string;
    obtainedMarks: number | null;
    status?: MarksComponentStatus;
  }>,
) {
  return {
    status: mark.status,
    totalObtained: numberValue(mark.totalObtained),
    note: mark.note,
    components,
  };
}

type EligibleStudent = Awaited<ReturnType<typeof examRepo.listEligibleStudents>>[number];

/** Show eligible students with no stored row as NOT_ENTERED, without writing. */
function rowsWithRoster(
  rows: MarkRowSource[],
  eligible: EligibleStudent[],
  schoolId: string,
  marksheetId: string,
): MarkRowSource[] {
  const rowsByStudent = new Map(rows.map((row) => [row.studentId, row]));
  if (
    eligible.length === rows.length &&
    eligible.every((student) => rowsByStudent.has(student.studentId))
  ) {
    return rows;
  }
  return eligible.map((student) => {
    const existing = rowsByStudent.get(student.studentId);
    if (existing) return existing;
    return {
      mark: {
        id: `missing-${student.studentId}`,
        schoolId,
        marksSheetId: marksheetId,
        studentId: student.studentId,
        status: 'NOT_ENTERED' as const,
        totalObtained: null,
        note: null,
        lastUpdatedSource: null,
        enteredBy: null,
        enteredAt: null,
        updatedAt: new Date(0),
      },
      rollNumber: student.rollNumber,
      studentId: student.studentId,
      studentName: student.fullName,
      components: [],
    } as unknown as MarkRowSource;
  });
}

function toClientRow(row: MarkRowSource, header: Header) {
  return {
    studentMarkId: row.mark.id,
    studentId: row.studentId,
    rollNumber: row.rollNumber,
    studentName: row.studentName,
    status: row.mark.status as 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED',
    note: row.mark.note,
    lastUpdatedSource: 'lastUpdatedSource' in row.mark ? row.mark.lastUpdatedSource : null,
    totalObtained: numberValue(row.mark.totalObtained),
    components: header.evaluations.map((component) => {
      const found = row.components.find((item) => item.assessmentComponentId === component.id);
      return {
        componentId: component.id,
        obtainedMarks: numberValue(found?.obtainedMarks),
        status: resolvedDraftStatus(
          found?.status,
          found?.obtainedMarks,
          'NOT_ENTERED',
        ) as 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED',
        lastUpdatedSource: found?.lastUpdatedSource ?? null,
      };
    }),
    updatedAt: row.mark.updatedAt.toISOString(),
  };
}

/** Keeps the pre-correction values on the request so reviewers can compare them later. */
async function captureBeforeEntries(
  tx: DbExecutor,
  schoolId: string,
  entries: EntryInput[],
): Promise<ProposedMarksEntry[]> {
  const studentMarkIds = entries.map((entry) => entry.studentMarkId);
  const rows = await tx
    .select()
    .from(studentMarks)
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        inArray(studentMarks.id, studentMarkIds),
      ),
    );
  const componentRows = await tx
    .select()
    .from(studentMarkComponents)
    .where(
      and(
        eq(studentMarkComponents.schoolId, schoolId),
        inArray(studentMarkComponents.studentMarkId, studentMarkIds),
      ),
    );
  const rowMap = new Map(rows.map((row) => [row.id, row]));
  return entries.map((entry) => {
    const row = rowMap.get(entry.studentMarkId);
    if (!row) return { ...entry, before: null };
    const beforeComponents = componentRows
      .filter((component) => component.studentMarkId === entry.studentMarkId)
      .map((component) => ({
        componentId: component.assessmentComponentId,
        obtainedMarks: numberValue(component.obtainedMarks),
        status: component.status,
      }));
    return { ...entry, before: snapshot(row, beforeComponents) };
  });
}

async function applyEntries(
  tx: Tx,
  header: Header,
  entries: EntryInput[],
  actorId: string,
  partial = false,
  source: MarksEntrySource = 'GRID',
  target: 'draft' | 'accepted' = 'draft',
  ownerUserId = actorId,
): Promise<EntryChange[]> {
  // Draft tables mirror the accepted tables column-for-column, so the same
  // write logic can target either store. Accepted marks are only written by
  // promotion, corrections, or accepted update requests.
  const rowTable = (target === 'draft' ? studentMarkDrafts : studentMarks) as typeof studentMarks;
  const componentTable = (
    target === 'draft' ? studentMarkComponentDrafts : studentMarkComponents
  ) as typeof studentMarkComponents;
  const missingIdToStudentId = new Map<string, string>();
  for (const entry of entries) {
    if (entry.studentMarkId.startsWith('missing-')) {
      missingIdToStudentId.set(entry.studentMarkId, entry.studentMarkId.slice('missing-'.length));
    }
  }

  let normalizedEntries = entries;
  if (missingIdToStudentId.size > 0) {
    if (target !== 'draft') {
      throw validationError('Virtual draft rows cannot be used for accepted mark updates.');
    }
    const studentIds = [...new Set(missingIdToStudentId.values())];
    const draftRows = await tx
      .select({ id: studentMarkDrafts.id, studentId: studentMarkDrafts.studentId })
      .from(studentMarkDrafts)
      .where(
        and(
          eq(studentMarkDrafts.schoolId, header.marksheet.schoolId),
          eq(studentMarkDrafts.marksSheetId, header.marksheet.id),
          eq(studentMarkDrafts.ownerUserId, ownerUserId),
          inArray(studentMarkDrafts.studentId, studentIds),
        ),
      );
    const realIdByStudentId = new Map(draftRows.map((row) => [row.studentId, row.id]));
    normalizedEntries = entries.map((entry) => {
      if (!entry.studentMarkId.startsWith('missing-')) return entry;
      const studentId = missingIdToStudentId.get(entry.studentMarkId)!;
      const realId = realIdByStudentId.get(studentId);
      if (!realId) {
        throw validationError('One or more student marks do not belong to your draft for this mark.');
      }
      return { ...entry, studentMarkId: realId };
    });
  }

  const rowIds = normalizedEntries.map((entry) => entry.studentMarkId);
  if (new Set(rowIds).size !== rowIds.length) {
    throw validationError('Each student mark may only appear once in a request.');
  }

  const rows = await tx
    .select()
    .from(rowTable)
    .where(
      and(
        eq(rowTable.schoolId, header.marksheet.schoolId),
        eq(rowTable.marksSheetId, header.marksheet.id),
        inArray(rowTable.id, rowIds),
        target === 'draft' ? eq(studentMarkDrafts.ownerUserId, ownerUserId) : undefined,
      ),
    );
  if (rows.length !== rowIds.length) {
    throw validationError(
      target === 'draft'
        ? 'One or more student marks do not belong to your draft for this mark.'
        : 'One or more student marks do not belong to this mark.',
    );
  }
  const rowMap = new Map(rows.map((row) => [row.id, row]));

  const componentDefs = header.evaluations;
  const componentMap = new Map(componentDefs.map((component) => [component.id, component]));
  if (componentDefs.length === 0) {
    throw invalidState('This subject has no assessment components configured.');
  }

  const existingComponents = await tx
    .select()
    .from(componentTable)
    .where(
      and(
        eq(componentTable.schoolId, header.marksheet.schoolId),
        inArray(componentTable.studentMarkId, rowIds),
      ),
    );

  const changes: EntryChange[] = [];
  const now = new Date();

  const rowUpdates: Array<{
    id: string;
    status: 'PRESENT' | 'ABSENT' | 'EXEMPTED' | 'NOT_ENTERED';
    totalObtained: string | null;
    note: string | null;
  }> = [];
  const componentUpserts: Array<{
    studentMarkId: string;
    assessmentComponentId: string;
    status: 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED';
    obtainedMarks: string | null;
  }> = [];

  for (const entry of normalizedEntries) {
    const row = rowMap.get(entry.studentMarkId);
    if (!row) throw notFound('Student mark not found.');

    const provided = new Map<
      string,
      { obtainedMarks: number | null; status: 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED' }
    >();
    for (const component of entry.components) {
      if (provided.has(component.componentId)) {
        throw validationError('Each assessment component may only appear once per row.');
      }
      const definition = componentMap.get(component.componentId);
      if (!definition) {
        throw validationError('A mark component does not belong to this subject.');
      }
      if (component.obtainedMarks !== null) {
        if (component.obtainedMarks > moneyValue(definition.maxMarks)) {
          throw validationError(
            `${definition.name} cannot exceed ${moneyValue(definition.maxMarks)} marks.`,
          );
        }
      }

      let componentStatus = component.status;
      if (!componentStatus) {
        // Backward compat: derive component status from row status.
        if (entry.status === 'PRESENT') {
          componentStatus = component.obtainedMarks === null ? 'NOT_ENTERED' : 'PRESENT';
        } else if (entry.status === 'ABSENT' || entry.status === 'EXEMPTED') {
          componentStatus = entry.status;
        } else {
          componentStatus = 'NOT_ENTERED';
        }
      }
      // A recorded mark means the evaluation happened, even on legacy rows whose
      // component status was saved as NOT_ENTERED by an older client.
      if (componentStatus === 'NOT_ENTERED' && component.obtainedMarks !== null) {
        componentStatus = 'PRESENT';
      }

      if (componentStatus === 'EXEMPTED' && !header.config.isOptional) {
        throw validationError('Only optional subjects can be marked exempted.');
      }
      if (componentStatus === 'PRESENT' && component.obtainedMarks === null) {
        throw validationError(`Enter ${definition.name} marks for every present student.`);
      }
      if ((componentStatus === 'ABSENT' || componentStatus === 'EXEMPTED') && component.obtainedMarks !== null) {
        throw validationError('Absent and exempted evaluations cannot contain component marks.');
      }

      provided.set(component.componentId, {
        obtainedMarks: component.obtainedMarks,
        status: componentStatus,
      });
    }

    const existingForRow = existingComponents.filter((component) => component.studentMarkId === row.id);
    const merged = new Map<
      string,
      { obtainedMarks: number | null; status: 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED' }
    >();
    for (const component of existingForRow) {
      merged.set(component.assessmentComponentId, {
        obtainedMarks: numberValue(component.obtainedMarks),
        status: (component.status as 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED') ?? 'NOT_ENTERED',
      });
    }
    for (const [componentId, value] of provided) {
      merged.set(componentId, value);
    }

    const resolvedComponents = componentDefs
      .filter((definition) => {
        if (!partial) return true;
        const current = merged.get(definition.id);
        // Partial updates touch only evaluations that already have an accepted
        // value or were proposed in this request. Never invent an untouched
        // NOT_ENTERED component, which would invalidate a single-evaluation
        // correction and clear the row status.
        return (
          current !== undefined &&
          (current.status !== 'NOT_ENTERED' || provided.has(definition.id))
        );
      })
      .map((definition) => {
        const current = merged.get(definition.id) ?? { obtainedMarks: null, status: 'NOT_ENTERED' as const };
        return { componentId: definition.id, ...current };
      });

    const hasNotEntered = resolvedComponents.some((component) => component.status === 'NOT_ENTERED');
    const hasPresent = resolvedComponents.some((component) => component.status === 'PRESENT');
    const allAbsent = resolvedComponents.every((component) => component.status === 'ABSENT');
    const allExempted = resolvedComponents.every((component) => component.status === 'EXEMPTED');

    let total: number | null = null;
    let resolvedStatus: 'PRESENT' | 'ABSENT' | 'EXEMPTED' | 'NOT_ENTERED';
    if (hasNotEntered) {
      resolvedStatus = 'NOT_ENTERED';
    } else if (hasPresent) {
      resolvedStatus = 'PRESENT';
      total =
        resolvedComponents.reduce<number>((sum, component) => {
          if (component.status !== 'PRESENT') return sum;
          return sum + Math.round((component.obtainedMarks ?? 0) * 100);
        }, 0) / 100;
    } else if (allAbsent) {
      resolvedStatus = 'ABSENT';
    } else if (allExempted) {
      resolvedStatus = 'EXEMPTED';
    } else {
      // Mixed ABSENT/EXEMPTED with no present marks.
      resolvedStatus = resolvedComponents.some((component) => component.status === 'ABSENT')
        ? 'ABSENT'
        : 'EXEMPTED';
    }

    if (!partial && hasNotEntered) {
      const missing = resolvedComponents.find((component) => component.status === 'NOT_ENTERED');
      const def = missing ? componentMap.get(missing.componentId) : null;
      throw validationError(`Enter ${def?.name ?? 'all'} marks for every present student.`);
    }

    if (resolvedStatus === 'EXEMPTED' && !header.config.isOptional) {
      throw validationError('Only optional subjects can be marked exempted.');
    }

    const beforeComponents = existingForRow.map((component) => ({
      componentId: component.assessmentComponentId,
      obtainedMarks: numberValue(component.obtainedMarks),
      status: component.status ?? 'NOT_ENTERED',
    }));
    const before = snapshot(row, beforeComponents);

    rowUpdates.push({
      id: row.id,
      status: resolvedStatus,
      totalObtained: resolvedStatus === 'PRESENT' ? formatMoney(total ?? 0) : null,
      note: entry.note ?? null,
    });

    for (const component of resolvedComponents) {
      componentUpserts.push({
        studentMarkId: row.id,
        assessmentComponentId: component.componentId,
        status: component.status,
        obtainedMarks: component.obtainedMarks === null ? null : formatMoney(component.obtainedMarks),
      });
    }

    const afterComponents = resolvedComponents.map((component) => ({
      componentId: component.componentId,
      obtainedMarks: component.obtainedMarks,
      status: component.status,
    }));
    const after = {
      status: resolvedStatus,
      totalObtained: resolvedStatus === 'PRESENT' ? total : null,
      note: entry.note ?? null,
      components: afterComponents,
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ studentMarkId: row.id, before, after });
    }
  }

  if (rowUpdates.length > 0) {
    const rowValues = sql.join(
      rowUpdates.map(
        (u) =>
          sql`(${u.id}::uuid, ${u.status}::mark_entry_status, ${u.totalObtained}::numeric, ${u.note}::text, ${source}::marks_entry_source, ${actorId}::uuid, ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz)`,
      ),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE ${rowTable} AS r
      SET status = v.status,
          total_obtained = v.total_obtained,
          note = v.note,
          last_updated_source = v.last_updated_source,
          entered_by = v.entered_by,
          entered_at = v.entered_at,
          updated_at = v.updated_at
      FROM (VALUES ${rowValues}) AS v(id, status, total_obtained, note, last_updated_source, entered_by, entered_at, updated_at)
      WHERE r.school_id = ${header.marksheet.schoolId} AND r.id = v.id
    `);
  }

  if (componentUpserts.length > 0) {
    const chunkSize = 500;
    for (let i = 0; i < componentUpserts.length; i += chunkSize) {
      const chunk = componentUpserts.slice(i, i + chunkSize);
      await tx
        .insert(componentTable)
        .values(
          chunk.map((component) => ({
            schoolId: header.marksheet.schoolId,
            studentMarkId: component.studentMarkId,
            assessmentComponentId: component.assessmentComponentId,
            status: component.status,
            obtainedMarks: component.obtainedMarks,
            lastUpdatedSource: source,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [
            componentTable.schoolId,
            componentTable.studentMarkId,
            componentTable.assessmentComponentId,
          ],
          set: {
            status: sql`excluded.status`,
            obtainedMarks: sql`excluded.obtained_marks`,
            lastUpdatedSource: sql`excluded.last_updated_source`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
  }

  return changes;
}

async function lockMarksheet(tx: Tx, schoolId: string, id: string) {
  const [row] = await tx
    .select()
    .from(marksSheets)
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.id, id)))
    .for('update');
  if (!row) throw notFound('mark not found.');
  return row;
}

function assertVersion(current: number, expected: number) {
  if (current !== expected) {
    throw versionConflict('This mark changed since you loaded it.', {
      currentVersion: current,
      expectedVersion: expected,
    });
  }
}

export interface MarksImportEntry {
  studentId: string;
  status: 'PRESENT' | 'ABSENT' | 'EXEMPTED';
  components: EntryInput['components'];
  note?: string | null;
}

/**
 * Apply validated spreadsheet rows to one drafts mark. The caller owns the
 * surrounding transaction so the import job and the mark change commit or
 * roll back together.
 */
export async function applyMarksImport(
  tx: Tx,
  header: Header,
  entries: MarksImportEntry[],
  actorId: string,
  expectedVersion?: number,
  partial = false,
  allowVerifiedRedraft = false,
) {
  const studentIds = entries.map((entry) => entry.studentId);
  if (new Set(studentIds).size !== studentIds.length) {
    throw validationError('Each student may only appear once in the spreadsheet.');
  }

  const sheet = await lockMarksheet(tx, header.marksheet.schoolId, header.marksheet.id);
  if (expectedVersion !== undefined && sheet.version !== expectedVersion) {
    throw versionConflict('This mark changed after the import was staged.', {
      currentVersion: sheet.version,
      expectedVersion,
    });
  }
  await lifecycle.ensureEvaluationLifecycle(
    tx,
    header.marksheet.schoolId,
    header.marksheet.id,
    header.evaluations.map((component) => component.id),
  );
  const lifecycleRows = await lifecycle.listEvaluationLifecycle(
    tx,
    header.marksheet.schoolId,
    header.marksheet.id,
  );
  const statusByComponent = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, lifecycle.asEvaluationStatus(row.status)]),
  );
  const incomingComponentIds = new Set(
    entries.flatMap((entry) => entry.components.map((component) => component.componentId)),
  );
  if (incomingComponentIds.size === 0) {
    throw validationError('The spreadsheet must contain at least one evaluation column.');
  }
  const blocked = [...incomingComponentIds].filter((componentId) => {
    const status = statusByComponent.get(componentId) ?? 'DRAFT';
    if (allowVerifiedRedraft && lifecycle.isApprovedEvaluationStatus(status)) return false;
    return status !== 'DRAFT' && status !== 'REJECTED';
  });
  if (blocked.length > 0) {
    const pending = blocked.some(
      (componentId) => statusByComponent.get(componentId) === 'SUBMITTED',
    );
    throw invalidState(
      pending
        ? 'Submitted evaluations cannot be re-imported while awaiting approval.'
        : 'Only draft, rejected, or verified marks can receive an import.',
    );
  }
  const redraftComponentIds = [...incomingComponentIds].filter((componentId) =>
    lifecycle.isApprovedEvaluationStatus(statusByComponent.get(componentId)),
  );
  if (redraftComponentIds.length > 0 && !allowVerifiedRedraft) {
    throw invalidState('Only School Admin can re-draft approved marks.');
  }
  for (const componentId of incomingComponentIds) {
    const componentWindow = entryWindowState(header, componentId);
    const isRedraft = redraftComponentIds.includes(componentId);
    if (!componentWindow.allowed && (!isRedraft || componentWindow.beforeStart)) {
      throw invalidState(componentWindow.reason ?? 'Marks entry is not allowed at this time.');
    }
  }

  if (redraftComponentIds.length > 0) {
    await seedDraftsFromAccepted(tx, header, actorId, redraftComponentIds);
  } else {
    await materializeRows(tx, header, actorId);
  }

  const markRows = await tx
    .select({ id: studentMarkDrafts.id, studentId: studentMarkDrafts.studentId })
    .from(studentMarkDrafts)
    .where(
      and(
        eq(studentMarkDrafts.schoolId, header.marksheet.schoolId),
        eq(studentMarkDrafts.marksSheetId, header.marksheet.id),
        eq(studentMarkDrafts.ownerUserId, actorId),
        inArray(studentMarkDrafts.studentId, studentIds),
      ),
    );
  const markByStudent = new Map(markRows.map((row) => [row.studentId, row.id]));

  const input: EntryInput[] = entries.map((entry) => {
    const studentMarkId = markByStudent.get(entry.studentId);
    if (!studentMarkId) {
      throw notFound('An imported student is not eligible for this mark.');
    }
    return {
      studentMarkId,
      status: entry.status,
      components: entry.components,
      note: entry.note ?? null,
    };
  });

  const changes = await applyEntries(tx, header, input, actorId, partial, 'EXCEL');
  const now = new Date();
  await lifecycle.transitionEvaluationsBatch(
    tx,
    [...incomingComponentIds]
      .filter((componentId) => {
        const status = statusByComponent.get(componentId) ?? 'DRAFT';
        return status === 'REJECTED' || redraftComponentIds.includes(componentId);
      })
      .map((componentId) => ({
        schoolId: header.marksheet.schoolId,
        marksheetId: header.marksheet.id,
        componentId,
        status: 'DRAFT' as const,
        actorId,
        reason: redraftComponentIds.includes(componentId)
          ? 'Re-drafted from spreadsheet import'
          : null,
      })),
  );
  await lifecycle.syncMarksheetLifecycle(tx, header.marksheet.schoolId, header.marksheet.id, {
    version: sheet.version + 1,
    rejectedAt: null,
    rejectedBy: null,
    rejectionReason: null,
    ...(redraftComponentIds.length > 0
      ? {
          reopenedAt: now,
          reopenedBy: actorId,
          reopenReason: 'Re-drafted from spreadsheet import',
        }
      : {}),
    lastModifiedBy: actorId,
    lastModifiedAt: now,
    updatedAt: now,
  });

  return { version: sheet.version + 1, changes: changes.length, processed: input.length };
}

interface EvaluationCompletionCounts {
  present: number;
  absent: number;
  exempted: number;
  missing: number;
  total: number;
}

function emptyEvaluationCounts(total: number): EvaluationCompletionCounts {
  return { present: 0, absent: 0, exempted: 0, missing: total, total };
}

function evaluationCompletionPercent(counts: EvaluationCompletionCounts) {
  if (counts.total === 0) return 0;
  return Math.round(
    ((counts.present + counts.absent + counts.exempted) / counts.total) * 100,
  );
}

function countsFromStatusMap(
  statuses: Map<string, number> | undefined,
  total: number,
): EvaluationCompletionCounts | null {
  if (!statuses || statuses.size === 0) return null;
  const counts = emptyEvaluationCounts(total);
  for (const [status, count] of statuses) {
    if (status === 'PRESENT') counts.present += count;
    else if (status === 'ABSENT') counts.absent += count;
    else if (status === 'EXEMPTED') counts.exempted += count;
    else counts.missing += count;
  }
  return counts;
}

/**
 * Completion counts for the active revision of each per-evaluation marksheet.
 * Falls back to a fully missing roster when no revision has been materialized.
 */


export async function listMarks(
  auth: AuthContext,
  query: {
    examinationId?: string;
    academicYearId?: string;
    classId?: string;
    subjectId?: string;
    status?: 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'PUBLISHED' | 'APPROVED' | 'COMPLETED';
    mine?: 'true' | 'false';
    page?: number;
    pageSize?: number;
  },
) {
  const pagination = parsePagination(query);
  const teacherId = auth.user.role === 'TEACHER' ? auth.user.id : undefined;
  const [pageRows, total] = await Promise.all([
    repo.listMarksheetListRows(auth.user.schoolId, query, teacherId, {
      limit: pagination.limit,
      offset: pagination.offset,
    }),
    repo.countMarksheetListRows(auth.user.schoolId, query, teacherId),
  ]);

  if (pageRows.length === 0) {
    return {
      rows: [],
      meta: pageMeta(pagination.page, pagination.pageSize, total),
    };
  }

  // Show the draft that matters for this viewer: the submitted draft while a
  // sheet awaits acceptance, otherwise the viewer's own private draft.
  const ownerBySheet = new Map(
    pageRows.map((row) => [
      row.marksheet.id,
      row.marksheet.submittedBy ?? auth.user.id,
    ]),
  );
  const [progressCounts, allComponents, eligibleCounts, lifecycleRows] = await Promise.all([
    examRepo.listMarksheetProgressCounts(
      auth.user.schoolId,
      pageRows.map((row) => row.marksheet.id),
      ownerBySheet,
    ),
    examRepo.listMarksheetComponentsByConfigs(
      auth.user.schoolId,
      pageRows.map((row) => row.config.id),
    ),
    examRepo.countEligibleStudentsByConfigs(
      auth.user.schoolId,
      pageRows.map((row) => ({
        configId: row.config.id,
        academicYearId: row.academicYearId,
        classId: row.classId,
        subjectId: row.subjectId,
        isOptional: row.config.isOptional,
      })),
    ),
    lifecycle.listEvaluationLifecycleForSheets(
      auth.user.schoolId,
      pageRows.map((row) => row.marksheet.id),
    ),
  ]);

  const { statusCounts: counts, componentCounts } = progressCounts;
  const lifecycleStatusBySheet = new Map<
    string,
    Map<string, ReturnType<typeof lifecycle.asEvaluationStatus>>
  >();
  for (const row of lifecycleRows) {
    if (!lifecycleStatusBySheet.has(row.marksheetId)) {
      lifecycleStatusBySheet.set(row.marksheetId, new Map());
    }
    lifecycleStatusBySheet
      .get(row.marksheetId)!
      .set(row.assessmentComponentId, lifecycle.asEvaluationStatus(row.status));
  }

  const countMap = new Map<string, Map<string, number>>();
  for (const count of counts) {
    if (!countMap.has(count.marksheetId)) countMap.set(count.marksheetId, new Map());
    countMap.get(count.marksheetId)!.set(count.status, count.count);
  }
  const componentCountMap = new Map<string, Map<string, number>>();
  for (const count of componentCounts) {
    const key = `${count.marksheetId}:${count.componentId}`;
    if (!componentCountMap.has(key)) componentCountMap.set(key, new Map());
    componentCountMap.get(key)!.set(count.status, count.count);
  }
  const componentsByConfig = new Map<string, typeof allComponents>();
  const componentById = new Map<string, (typeof allComponents)[number]>();
  for (const component of allComponents) {
    const configId = component.examSubjectConfigurationId;
    if (!componentsByConfig.has(configId)) componentsByConfig.set(configId, []);
    componentsByConfig.get(configId)!.push(component);
    componentById.set(component.id, component);
  }

  const eligibleBySheet = new Map<string, number>();
  for (const row of pageRows) {
    const sheetCounts = countMap.get(row.marksheet.id);
    const present = sheetCounts?.get('PRESENT') ?? 0;
    const absent = sheetCounts?.get('ABSENT') ?? 0;
    const exempted = sheetCounts?.get('EXEMPTED') ?? 0;
    eligibleBySheet.set(
      row.marksheet.id,
      Math.max(
        eligibleCounts.get(row.config.id) ?? 0,
        present + absent + exempted + (sheetCounts?.get('NOT_ENTERED') ?? 0),
      ),
    );
  }

  const data = pageRows.map((row) => {
    const components = componentsByConfig.get(row.config.id) ?? [];
    const sheetCounts = countMap.get(row.marksheet.id);
    const present = sheetCounts?.get('PRESENT') ?? 0;
    const absent = sheetCounts?.get('ABSENT') ?? 0;
    const exempted = sheetCounts?.get('EXEMPTED') ?? 0;
    const totalStudents = eligibleBySheet.get(row.marksheet.id) ?? 0;
    const selectedComponent = row.marksheet.assessmentComponentId
      ? componentById.get(row.marksheet.assessmentComponentId)
      : undefined;
    const scheduleComponent = selectedComponent ?? components[0];
    const windowComponents = selectedComponent ? [selectedComponent] : components;
    const windowState = computeMarksEntryWindow(
      windowComponents,
      row.config.marksEntryEndAt,
      selectedComponent?.marksEntryDeadline,
    );
    const counts =
      (selectedComponent
        ? countsFromStatusMap(
            componentCountMap.get(`${row.marksheet.id}:${selectedComponent.id}`),
            totalStudents,
          )
        : null) ?? emptyEvaluationCounts(totalStudents);
    const legacyCompletion =
      totalStudents === 0 ? 0 : Math.round(((present + absent + exempted) / totalStudents) * 100);
    const evaluationsForSheet = (selectedComponent ? [selectedComponent] : components).map(
      (component) => {
        const componentTotals = countsFromStatusMap(
          componentCountMap.get(`${row.marksheet.id}:${component.id}`),
          totalStudents,
        );
        const componentCounts =
          componentTotals ??
          (component.id === selectedComponent?.id ? counts : emptyEvaluationCounts(totalStudents));
        return {
          componentId: component.id,
          name: component.name,
          type: component.componentType,
          maxMarks: moneyValue(component.maxMarks),
          marksEntryDeadline: component.marksEntryDeadline?.toISOString() ?? null,
          status:
            lifecycleStatusBySheet.get(row.marksheet.id)?.get(component.id) ??
            lifecycle.asEvaluationStatus(row.marksheet.status),
          completion: evaluationCompletionPercent(componentCounts),
          counts: componentCounts,
        };
      },
    );

    return {
      id: row.marksheet.id,
      version: row.marksheet.version,
      status: row.marksheet.status,
      examId: row.examId,
      examName: row.examName,
      examStatus: row.examStatus,
      academicYearId: row.academicYearId,
      academicYearName: row.academicYearName,
      classId: row.classId,
      className: row.className,
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      teacherName: row.assignedTeacherName,
      fullMarks: selectedComponent
        ? moneyValue(selectedComponent.maxMarks)
        : fullMarksFromComponents(components),
      evaluation: selectedComponent
        ? {
            id: selectedComponent.id,
            name: selectedComponent.name,
            type: selectedComponent.componentType,
            maxMarks: moneyValue(selectedComponent.maxMarks),
            marksEntryDeadline: selectedComponent.marksEntryDeadline?.toISOString() ?? null,
            status:
              lifecycleStatusBySheet.get(row.marksheet.id)?.get(selectedComponent.id) ??
              lifecycle.asEvaluationStatus(row.marksheet.status),
          }
        : null,
      evaluationCompletion: selectedComponent ? evaluationCompletionPercent(counts) : legacyCompletion,
      evaluationCounts: counts,
      evaluations: evaluationsForSheet,
      schedule: scheduleComponent?.examDate
        ? {
            examDate: scheduleComponent.examDate,
            startTime: scheduleComponent.startTime
              ? formatScheduleTime(scheduleComponent.startTime)
              : null,
            endTime: scheduleComponent.endTime ? formatScheduleTime(scheduleComponent.endTime) : null,
          }
        : null,
      marksEntryWindow: {
        opensAt: windowState.start?.toISOString() ?? null,
        closesAt: windowState.end?.toISOString() ?? null,
      },
      totalStudents,
      enteredCount: present,
      absentCount: absent,
      exemptedCount: exempted,
      notEnteredCount: Math.max(0, totalStudents - present - absent - exempted),
      hasMarks: present + absent + exempted > 0,
      marksEntryEndAt: row.config.marksEntryEndAt?.toISOString() ?? null,
      lastModifiedAt: row.marksheet.lastModifiedAt?.toISOString() ?? null,
      updatedAt: row.marksheet.updatedAt.toISOString(),
    };
  });

  return {
    rows: data,
    meta: pageMeta(pagination.page, pagination.pageSize, total),
  };
}

export async function getMark(auth: AuthContext, id: string) {
  const header = await requireHeader(auth, id);
  const lifecycleRows = await lifecycle.listEvaluationLifecycle(
    db,
    header.marksheet.schoolId,
    header.marksheet.id,
  );
  const state = await editableState(header, null, lifecycleRows);
  const lifecycleByComponentForView = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, row]),
  );
  const globalEntryReason = assertGlobalEntryAllowed(header);
  const hasPendingEvaluation = lifecycleRows.some((row) => row.status === 'SUBMITTED');
  const hasEditableEvaluation =
    !globalEntryReason &&
    header.evaluations.some((component) => {
      const row = lifecycleByComponentForView.get(component.id);
      const status = lifecycle.asEvaluationStatus(row?.status);
      return status !== 'SUBMITTED' && !lifecycle.isApprovedEvaluationStatus(status);
    });

  const pending = pendingEvaluations(header);
  const submittedById = header.marksheet.submittedBy;
  const draftOwnerId = auth.user.id;
  const pendingOwners = [...new Set(pending.map((entry) => entry.ownerUserId))];
  const userIdsToLookup = [
    ...new Set(
      [submittedById, ...pendingOwners].filter(
        (userId): userId is string => Boolean(userId) && userId !== auth.user.id,
      ),
    ),
  ];
  const pendingOwnersToFetch = pendingOwners.filter((owner) => owner !== draftOwnerId);
  const [acceptedRaw, draftRaw, scheme, eligible, optedOut, lookedUpUsers, fetchedSubmittedDraftLists] =
    await Promise.all([
      examRepo.listMarksheetRows(auth.user.schoolId, id),
      hasEditableEvaluation || hasPendingEvaluation
        ? examRepo.listMarksheetDraftRows(auth.user.schoolId, id, draftOwnerId)
        : Promise.resolve([]),
      examRepo.findGradingScheme(auth.user.schoolId, header.gradingSchemeId),
      examRepo.listEligibleStudents(
        auth.user.schoolId,
        header.academicYearId,
        header.classId,
        header.config.subjectId,
        header.config.isOptional,
      ),
      header.config.isOptional
        ? examRepo.listOptedOutStudents(
            auth.user.schoolId,
            header.academicYearId,
            header.classId,
            header.config.subjectId,
          )
        : Promise.resolve([]),
      userIdsToLookup.length > 0
        ? db
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(and(eq(users.schoolId, auth.user.schoolId), inArray(users.id, userIdsToLookup)))
        : Promise.resolve([]),
      Promise.all(
        pendingOwnersToFetch.map((owner) =>
          examRepo.listMarksheetDraftRows(auth.user.schoolId, id, owner),
        ),
      ),
    ]);
  const submittedDraftLists = pendingOwners.map((owner) =>
    owner === draftOwnerId
      ? draftRaw
      : (fetchedSubmittedDraftLists[pendingOwnersToFetch.indexOf(owner)] ?? []),
  );

  const userNameById = new Map(lookedUpUsers.map((user) => [user.id, user.fullName]));
  userNameById.set(auth.user.id, auth.user.fullName);
  const draftOwnerUser = { id: auth.user.id, fullName: auth.user.fullName };
  const submittedByUser = submittedById
    ? { id: submittedById, fullName: userNameById.get(submittedById) ?? null }
    : null;
  const pendingOwnerUsers = pendingOwners.map((ownerId) => ({
    id: ownerId,
    fullName: userNameById.get(ownerId) ?? null,
  }));

  // Draft entry reads the caller's staging rows. When an evaluation is editable
  // or pending, show the draft view even if no draft rows have been persisted
  // yet; rowsWithRoster fills eligible students as NOT_ENTERED virtual rows.
  const showDraftRows = hasEditableEvaluation || hasPendingEvaluation;
  const activeRaw = showDraftRows
    ? (draftRaw as MarkRowSource[])
    : (acceptedRaw as MarkRowSource[]);
  const displayRows = rowsWithRoster(activeRaw, eligible, header.marksheet.schoolId, id);
  const acceptedRows = rowsWithRoster(
    acceptedRaw as MarkRowSource[],
    eligible,
    header.marksheet.schoolId,
    id,
  );

  const submittedByStudent = new Map<string, MarkRowSource>();
  for (const list of submittedDraftLists) {
    for (const row of list) {
      const existing = submittedByStudent.get(row.studentId);
      if (!existing) {
        const copy = { ...row, components: [...row.components] } as MarkRowSource;
        submittedByStudent.set(row.studentId, copy);
        continue;
      }
      for (const component of row.components) {
        if (
          !existing.components.some(
            (item) => item.assessmentComponentId === component.assessmentComponentId,
          )
        ) {
          existing.components.push(component);
        }
      }
    }
  }
  const submittedDisplayRows =
    pending.length > 0
      ? rowsWithRoster([...submittedByStudent.values()], eligible, header.marksheet.schoolId, id)
      : [];
  const pendingOwnerNames = new Map(pendingOwnerUsers.map((user) => [user.id, user.fullName]));

  const totalStudents = Math.max(eligible.length, displayRows.length);
  const counts = {
    present: displayRows.filter((row) => row.mark.status === 'PRESENT').length,
    absent: displayRows.filter((row) => row.mark.status === 'ABSENT').length,
    exempted: displayRows.filter((row) => row.mark.status === 'EXEMPTED').length,
    notEntered: displayRows.filter((row) => row.mark.status === 'NOT_ENTERED').length,
  };

  const lifecycleByComponent = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, row]),
  );
  const evaluationStatusViews = header.evaluations.map((component) => {
    const row = lifecycleByComponent.get(component.id);
    const resolved = displayRows.filter((student) => {
      const found = student.components.find(
        (item) => item.assessmentComponentId === component.id,
      );
      return (
        resolvedDraftStatus(found?.status, found?.obtainedMarks, 'NOT_ENTERED') !== 'NOT_ENTERED'
      );
    }).length;
    return {
      componentId: component.id,
      name: component.name,
      type: component.componentType,
      status: lifecycle.asEvaluationStatus(row?.status),
      version: row?.version ?? 1,
      ownerUserId: row?.ownerUserId ?? null,
      submittedAt: row?.submittedAt?.toISOString() ?? null,
      approvedAt: row?.approvedAt?.toISOString() ?? null,
      approvedBy: row?.approvedBy ?? null,
      completedAt: row?.completedAt?.toISOString() ?? null,
      completedBy: row?.completedBy ?? null,
      verifiedAt: row?.verifiedAt?.toISOString() ?? null,
      rejectedAt: row?.rejectedAt?.toISOString() ?? null,
      rejectionReason: row?.rejectionReason ?? null,
      reopenedAt: row?.reopenedAt?.toISOString() ?? null,
      completion: displayRows.length === 0 ? 0 : Math.round((resolved / displayRows.length) * 100),
      resolved,
      total: displayRows.length,
    };
  });
  const rejectedLifecycle = lifecycleRows
    .filter((row) => row.status === 'REJECTED')
    .sort((a, b) => (b.rejectedAt?.getTime() ?? 0) - (a.rejectedAt?.getTime() ?? 0))[0];

  return {
    id: header.marksheet.id,
    version: header.marksheet.version,
    status: header.marksheet.status,
    isOptional: header.config.isOptional,
    exam: { id: header.examId, name: header.examName, status: header.examStatus },
    academicYear: { id: header.academicYearId, name: header.academicYearName },
    class: { id: header.classId, name: header.className },
    subject: { id: header.subjectId, name: header.subjectName, code: header.subjectCode },
    evaluations: header.evaluations
      .filter(
        (component) => component.componentType === 'WRITTEN' || component.componentType === 'ORAL',
      )
      .map((component) => ({
        type: component.componentType as 'WRITTEN' | 'ORAL',
        fullMarks: moneyValue(component.maxMarks),
        examDate: component.examDate,
        startTime: component.startTime?.slice(0, 5) ?? null,
        endTime: component.endTime?.slice(0, 5) ?? null,
      })),
    schedule: header.evaluations[0]?.examDate
      ? {
          examDate: header.evaluations[0].examDate,
          startTime: header.evaluations[0].startTime?.slice(0, 5) ?? null,
          endTime: header.evaluations[0].endTime?.slice(0, 5) ?? null,
        }
      : null,
    marksEntryWindow: (() => {
      const selectedEvaluation = header.evaluations.find(
        (component) => component.id === header.marksheet.assessmentComponentId,
      );
      const windowState = computeMarksEntryWindow(
        header.evaluations,
        header.config.marksEntryEndAt,
        selectedEvaluation?.marksEntryDeadline,
      );
      return {
        opensAt: windowState.start?.toISOString() ?? null,
        closesAt: windowState.end?.toISOString() ?? null,
      };
    })(),
    fullMarks: fullMarksFromComponents(header.evaluations),
    gradingScheme: scheme
      ? {
          id: scheme.id,
          name: scheme.name,
          bands: scheme.bands.map((band) => ({
            grade: band.grade,
            minPercentage: moneyValue(band.minPercentage),
            maxPercentage: moneyValue(band.maxPercentage),
            gradePoint: numberValue(band.gradePoint),
            isPass: band.isPass,
            sortOrder: band.sortOrder,
          })),
        }
      : null,
    teacher: header.assignedTeacherId
      ? { id: header.assignedTeacherId, name: header.assignedTeacherName }
      : null,
    components: header.evaluations.map((component) => ({
      id: component.id,
      name: component.name,
      type: component.componentType,
      maxMarks: moneyValue(component.maxMarks),
      examDate: component.examDate,
      startTime: component.startTime?.slice(0, 5) ?? null,
      endTime: component.endTime?.slice(0, 5) ?? null,
      displayOrder: component.displayOrder,
    })),
    /** Authoritative evaluation lifecycle state for every evaluation. */
    evaluationStatuses: evaluationStatusViews,
    rows: displayRows.map((row) => toClientRow(row, header)),
    // Proposed values for the evaluations awaiting approval. Kept separate so
    // the owner can keep drafting the remaining evaluations in `rows`.
    submittedRows:
      pending.length > 0 ? submittedDisplayRows.map((row) => toClientRow(row, header)) : null,
    submittedEvaluationIds: pending.map((entry) => entry.componentId),
    editableEvaluationIds: header.evaluations
      .map((component) => component.id)
      .filter((componentId) => {
        if (globalEntryReason) return false;
        const row = lifecycleByComponent.get(componentId);
        const status = lifecycle.asEvaluationStatus(row?.status);
        if (status !== 'DRAFT' && status !== 'REJECTED') return false;
        const window = entryWindowState(header, componentId);
        return window.allowed;
      }),
    // Accepted record view, exposed separately for the main table and the
    // read-only "Approved marks" column in the draft modal.
    acceptedRows: acceptedRows.map((row) => toClientRow(row, header)),
    optedOutRows: optedOut.map((row) => ({
      studentId: row.studentId,
      rollNumber: row.rollNumber,
      studentName: row.fullName,
    })),
    counts: {
      ...counts,
      totalStudents,
      totalRows: displayRows.length,
    },
    editable: state.editable,
    editableReason: state.editableReason,
    correctionAllowed: state.correctionAllowed,
    submittedAt: header.marksheet.submittedAt?.toISOString() ?? null,
    submittedBy: submittedById,
    /** Whose draft is exposed in `rows` (always the caller's private draft). */
    draftOwner: draftOwnerUser
      ? {
          id: draftOwnerUser.id,
          name: draftOwnerUser.fullName,
          isOwn: draftOwnerUser.id === auth.user.id,
        }
      : null,
    /** Non-null while evaluations are awaiting School Admin acceptance. */
    pendingSubmission:
      pending.length > 0 && submittedById && submittedByUser
        ? {
            submittedBy: submittedById,
            submittedByName: submittedByUser.fullName,
            isOwn: submittedById === auth.user.id,
            submittedAt: header.marksheet.submittedAt?.toISOString() ?? null,
            evaluations: pending.map((entry) => ({
              componentId: entry.componentId,
              ownerUserId: entry.ownerUserId,
              ownerName: pendingOwnerNames.get(entry.ownerUserId) ?? null,
              submittedAt: entry.submittedAt,
            })),
          }
        : null,
    rejection: rejectedLifecycle?.rejectionReason
      ? {
          reason: rejectedLifecycle.rejectionReason,
          at: rejectedLifecycle.rejectedAt?.toISOString() ?? null,
          componentId: rejectedLifecycle.assessmentComponentId,
        }
      : header.marksheet.rejectionReason
        ? {
            reason: header.marksheet.rejectionReason,
            at: header.marksheet.rejectedAt?.toISOString() ?? null,
            componentId: null,
          }
        : null,
  };
}

export async function updateEntries(
  auth: AuthContext,
  id: string,
  input: UpdateEntriesInput,
  meta: RequestMeta,
) {
  const header = await requireHeader(auth, id);
  const globalReason = assertGlobalEntryAllowed(header);
  if (globalReason) throw invalidState(globalReason);
  const incomingIds = new Set(
    input.entries.flatMap((entry) => entry.components.map((component) => component.componentId)),
  );
  if (incomingIds.size === 0) {
    throw validationError('Select at least one evaluation to edit.');
  }
  const lifecycleRows = await lifecycle.listEvaluationLifecycle(
    db,
    header.marksheet.schoolId,
    header.marksheet.id,
  );
  const statusByComponent = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, lifecycle.asEvaluationStatus(row.status)]),
  );
  for (const componentId of incomingIds) {
    const status = statusByComponent.get(componentId) ?? 'DRAFT';
    if (status !== 'DRAFT' && status !== 'REJECTED') {
      throw invalidState(
        status === 'SUBMITTED'
          ? 'This evaluation is awaiting approval and cannot be edited.'
          : 'Approved marks must be re-drafted before they can be edited.',
      );
    }
    const window = entryWindowState(header, componentId);
    if (!window.allowed) {
      throw invalidState(window.reason ?? 'Marks entry is not allowed at this time.');
    }
  }

  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const currentRows = await lifecycle.ensureEvaluationLifecycle(
      tx,
      header.marksheet.schoolId,
      header.marksheet.id,
      header.evaluations.map((component) => component.id),
    );
    const currentStatus = new Map(
      currentRows.map((row) => [row.assessmentComponentId, lifecycle.asEvaluationStatus(row.status)]),
    );
    for (const componentId of incomingIds) {
      const status = currentStatus.get(componentId) ?? 'DRAFT';
      if (status !== 'DRAFT' && status !== 'REJECTED') {
        throw invalidState('This evaluation can no longer be edited.');
      }
    }
    await materializeRows(tx, header, auth.user.id);
    await applyEntries(
      tx,
      header,
      input.entries,
      auth.user.id,
      input.partial ?? false,
      input.source,
      'draft',
      auth.user.id,
    );
    const now = new Date();
    await lifecycle.transitionEvaluationsBatch(
      tx,
      [...incomingIds]
        .filter((componentId) => currentStatus.get(componentId) === 'REJECTED')
        .map((componentId) => ({
          schoolId: auth.user.schoolId,
          marksheetId: id,
          componentId,
          status: 'DRAFT' as const,
          actorId: auth.user.id,
        })),
    );
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      rejectedAt: null,
      rejectedBy: null,
      rejectionReason: null,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });

  return getMark(auth, id);
}

type DraftStatus = 'PRESENT' | 'ABSENT' | 'EXEMPTED' | 'NOT_ENTERED';

/** Component drafts can hold a mark with a legacy NOT_ENTERED status. */
function resolvedDraftStatus(
  status: string | null | undefined,
  obtainedMarks: string | null | undefined,
  fallback: string,
): DraftStatus {
  const candidate = (status ?? fallback) as DraftStatus;
  if (candidate === 'NOT_ENTERED' && numberValue(obtainedMarks) !== null) return 'PRESENT';
  return candidate;
}

type ComponentStatusView = Pick<
  typeof studentMarkComponentDrafts.$inferSelect,
  'assessmentComponentId' | 'status' | 'obtainedMarks'
>;

/** Row status/total for promotion, using only evaluations that have a status. */
function summarizeDraftRow(
  row: typeof studentMarkDrafts.$inferSelect,
  components: ComponentStatusView[],
): { status: DraftStatus; total: number | null } {
  const statuses = components.map((component) =>
    resolvedDraftStatus(component.status, component.obtainedMarks, row.status),
  );
  const resolved = statuses.filter((status) => status !== 'NOT_ENTERED');

  if (resolved.some((status) => status === 'PRESENT')) {
    const total = components.reduce(
      (sum, component, index) =>
        statuses[index] === 'PRESENT' ? sum + moneyValue(component.obtainedMarks) : sum,
      0,
    );
    return { status: 'PRESENT', total };
  }
  if (resolved.length === 0) {
    return row.status === 'PRESENT'
      ? { status: 'PRESENT', total: moneyValue(row.totalObtained) }
      : { status: row.status as DraftStatus, total: null };
  }
  if (resolved.every((status) => status === 'ABSENT')) return { status: 'ABSENT', total: null };
  if (resolved.every((status) => status === 'EXEMPTED')) return { status: 'EXEMPTED', total: null };
  return {
    status: resolved.some((status) => status === 'ABSENT') ? 'ABSENT' : 'EXEMPTED',
    total: null,
  };
}

export async function submitMark(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; componentId?: string },
  meta: RequestMeta,
) {
  const header = await requireHeader(auth, id);
  const globalReason = assertGlobalEntryAllowed(header);
  if (globalReason) throw invalidState(globalReason);
  const { expectedVersion } = input;
  // Submissions are always evaluation-based. Combined sheets send the
  // evaluation explicitly; evaluation-specific sheets carry it on the sheet.
  const targetComponentId = input.componentId ?? header.marksheet.assessmentComponentId ?? null;
  if (!targetComponentId) {
    throw validationError('Select an evaluation to submit.');
  }
  if (!header.evaluations.some((component) => component.id === targetComponentId)) {
    throw validationError('This evaluation does not belong to the marksheet.');
  }
  const window = entryWindowState(header, targetComponentId);
  if (!window.allowed) throw invalidState(window.reason ?? 'Marks entry is not allowed at this time.');

  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, expectedVersion);
    const currentRows = await lifecycle.ensureEvaluationLifecycle(
      tx,
      auth.user.schoolId,
      id,
      header.evaluations.map((component) => component.id),
    );
    const targetRow = currentRows.find(
      (row) => row.assessmentComponentId === targetComponentId,
    );
    const targetStatus = lifecycle.asEvaluationStatus(targetRow?.status);
    if (targetStatus !== 'DRAFT' && targetStatus !== 'REJECTED') {
      throw invalidState(
        targetStatus === 'SUBMITTED'
          ? 'This evaluation is already awaiting approval.'
          : 'Approved marks must be re-drafted before they can be submitted again.',
      );
    }

    await materializeRows(tx, header, auth.user.id);
    const draft = await readDraftSnapshot(tx, auth.user.schoolId, id, auth.user.id);
    if (draft.rows.length === 0) {
      throw invalidState('Cannot submit marks because there are no eligible students for this marksheet.');
    }
    const now = new Date();
    const targets = new Set([targetComponentId]);

    const targetsByRow = new Map<string, Array<(typeof draft.components)[number]>>();
    for (const component of draft.components) {
      if (!targets.has(component.assessmentComponentId)) continue;
      const list = targetsByRow.get(component.studentMarkId) ?? [];
      list.push(component);
      targetsByRow.set(component.studentMarkId, list);
    }
    const unresolved = draft.rows.filter((row) => {
      const components = targetsByRow.get(row.id) ?? [];
      // A component-level submission needs a component record. Falling back to
      // the row status would accept a stale PRESENT left by another evaluation.
      return !components.some(
        (component) =>
          resolvedDraftStatus(component.status, component.obtainedMarks, 'NOT_ENTERED') !==
          'NOT_ENTERED',
      );
    });
    if (unresolved.length > 0) {
      throw new AppError('RESULT_INCOMPLETE', 422, 'Every eligible student must have a resolved mark.', {
        studentMarkIds: unresolved.map((row) => row.id),
        count: unresolved.length,
        componentId: targetComponentId,
      });
    }

    const draftUpdates = draft.rows.map((row) => {
      const summary = summarizeDraftRow(
        row,
        draft.components.filter((component) => component.studentMarkId === row.id),
      );
      return {
        id: row.id,
        status: summary.status,
        totalObtained: summary.total === null ? null : formatMoney(summary.total),
      };
    });
    if (draftUpdates.length > 0) {
      const values = sql.join(
        draftUpdates.map(
          (u) => sql`(${u.id}::uuid, ${u.status}::mark_entry_status, ${u.totalObtained}::numeric)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE student_mark_drafts AS d
        SET status = v.status,
            total_obtained = v.total_obtained,
            updated_at = ${now.toISOString()}::timestamptz
        FROM (VALUES ${values}) AS v(id, status, total_obtained)
        WHERE d.school_id = ${auth.user.schoolId} AND d.id = v.id
      `);
    }

    await lifecycle.transitionEvaluation(tx, {
      schoolId: auth.user.schoolId,
      marksheetId: id,
      componentId: targetComponentId,
      status: 'SUBMITTED',
      actorId: auth.user.id,
    });
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      submittedAt: now,
      submittedBy: auth.user.id,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });

  return getMark(auth, id);
}

export async function verifyMark(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; componentId?: string; complete?: boolean },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can approve marks and update actual marks.');
  }
  const header = await requireHeader(auth, id);
  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const lifecycleRows = await lifecycle.listEvaluationLifecycle(tx, auth.user.schoolId, id);
    const submitted = lifecycleRows.filter((row) => row.status === 'SUBMITTED');
    const targets = input.componentId
      ? submitted.filter((row) => row.assessmentComponentId === input.componentId)
      : submitted;
    if (targets.length === 0) {
      throw invalidState(
        input.componentId
          ? 'This evaluation is not awaiting approval.'
          : 'No evaluations are awaiting approval.',
      );
    }
    // Each pending evaluation is promoted from the draft owned by the user who
    // submitted it. Other private drafts (including edits to evaluations that
    // were never submitted) are left untouched.
    const byOwner = new Map<string, string[]>();
    for (const row of targets) {
      const ownerId = row.ownerUserId;
      if (!ownerId) throw invalidState('The submitting owner could not be resolved.');
      const list = byOwner.get(ownerId) ?? [];
      list.push(row.assessmentComponentId);
      byOwner.set(ownerId, list);
    }
    const now = new Date();
    await tx.execute(sql`select set_config('app.correction_mode', 'on', true)`);
    for (const [ownerId, componentIds] of byOwner) {
      const componentIdSet = new Set(componentIds);
      const submittedDraft = await readDraftSnapshot(tx, auth.user.schoolId, id, ownerId);
      const unresolvedRows = submittedDraft.rows.filter(
        (row) =>
          !submittedDraft.components.some(
            (component) =>
              component.studentMarkId === row.id &&
              componentIdSet.has(component.assessmentComponentId) &&
              resolvedDraftStatus(component.status, component.obtainedMarks, 'NOT_ENTERED') !==
                'NOT_ENTERED',
          ),
      );
      if (unresolvedRows.length > 0) {
        throw new AppError('RESULT_INCOMPLETE', 422, 'Every eligible student must have a resolved mark.', {
          studentMarkIds: unresolvedRows.map((row) => row.id),
          count: unresolvedRows.length,
        });
      }
      await promoteDrafts(tx, auth.user.schoolId, id, ownerId, auth.user.id, now, componentIdSet);
    }
    const finalStatus = input.complete === false ? 'APPROVED' : 'COMPLETED';
    await lifecycle.transitionEvaluationsBatch(
      tx,
      targets.map((row) => ({
        schoolId: auth.user.schoolId,
        marksheetId: id,
        componentId: row.assessmentComponentId,
        status: finalStatus,
        actorId: auth.user.id,
      })),
    );
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      verifiedAt: now,
      verifiedBy: auth.user.id,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });
  return getMark(auth, id);
}

/**
 * Finalize evaluations that were approved without completing. Approval by
 * default completes immediately, so this is only needed for callers that
 * deliberately stopped at APPROVED.
 */
export async function completeMark(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; componentId?: string },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can complete marks evaluations.');
  }
  await requireHeader(auth, id);
  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const lifecycleRows = await lifecycle.listEvaluationLifecycle(tx, auth.user.schoolId, id);
    const approved = lifecycleRows.filter((row) => row.status === 'APPROVED');
    const targets = input.componentId
      ? approved.filter((row) => row.assessmentComponentId === input.componentId)
      : approved;
    if (targets.length === 0) {
      throw invalidState('No approved evaluations are waiting to be completed.');
    }
    const now = new Date();
    await lifecycle.transitionEvaluationsBatch(
      tx,
      targets.map((row) => ({
        schoolId: auth.user.schoolId,
        marksheetId: id,
        componentId: row.assessmentComponentId,
        status: 'COMPLETED' as const,
        actorId: auth.user.id,
      })),
    );
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      verifiedAt: now,
      verifiedBy: auth.user.id,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });
  return getMark(auth, id);
}

export async function rejectMark(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; reason: string; componentId?: string },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can reject marks updates.');
  }
  const header = await requireHeader(auth, id);
  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const lifecycleRows = await lifecycle.listEvaluationLifecycle(tx, auth.user.schoolId, id);
    const submitted = lifecycleRows.filter((row) => row.status === 'SUBMITTED');
    const targets = input.componentId
      ? submitted.filter((row) => row.assessmentComponentId === input.componentId)
      : submitted;
    if (targets.length === 0) {
      throw invalidState(
        input.componentId
          ? 'This evaluation is not awaiting approval.'
          : 'No evaluations are awaiting approval.',
      );
    }
    const now = new Date();
    // Return only the submitted evaluations to their owners. Other draft work
    // stays private, including evaluations that were never submitted.
    const byOwner = new Map<string, string[]>();
    for (const row of targets) {
      if (!row.ownerUserId) throw invalidState('The submitting owner could not be resolved.');
      const list = byOwner.get(row.ownerUserId) ?? [];
      list.push(row.assessmentComponentId);
      byOwner.set(row.ownerUserId, list);
    }
    for (const [ownerId, componentIds] of byOwner) {
      await clearSubmittedComponents(tx, auth.user.schoolId, id, ownerId, componentIds);
    }
    await lifecycle.transitionEvaluationsBatch(
      tx,
      targets.map((row) => ({
        schoolId: auth.user.schoolId,
        marksheetId: id,
        componentId: row.assessmentComponentId,
        status: 'REJECTED' as const,
        actorId: auth.user.id,
        reason: input.reason,
      })),
    );
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      rejectedAt: now,
      rejectedBy: auth.user.id,
      rejectionReason: input.reason,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });
  return getMark(auth, id);
}

export async function reopenMark(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; reason: string; componentId?: string },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can re-draft evaluations.');
  }
  const header = await requireHeader(auth, id);
  await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const lifecycleRows = await lifecycle.ensureEvaluationLifecycle(
      tx,
      auth.user.schoolId,
      id,
      header.evaluations.map((component) => component.id),
    );
    const candidates = lifecycleRows.filter((row) => {
      const status = lifecycle.asEvaluationStatus(row.status);
      return status === 'SUBMITTED' || lifecycle.isApprovedEvaluationStatus(status);
    });
    const targets = input.componentId
      ? candidates.filter((row) => row.assessmentComponentId === input.componentId)
      : candidates;
    if (targets.length === 0) {
      throw invalidState('Only submitted or approved evaluations can be re-drafted.');
    }
    const approvedIds = targets
      .filter((row) => lifecycle.isApprovedEvaluationStatus(row.status))
      .map((row) => row.assessmentComponentId);
    // An approved evaluation has no draft for the caller any more. Seed it from
    // accepted marks so untouched evaluations keep their values. Only School Admin
    // can re-draft; a re-drafted evaluation must be submitted and approved again.
    if (approvedIds.length > 0) {
      await seedDraftsFromAccepted(tx, header, auth.user.id, approvedIds);
    }
    const now = new Date();
    await lifecycle.transitionEvaluationsBatch(
      tx,
      targets.map((row) => ({
        schoolId: auth.user.schoolId,
        marksheetId: id,
        componentId: row.assessmentComponentId,
        status: 'DRAFT' as const,
        actorId: auth.user.id,
        reason: input.reason,
      })),
    );
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      reopenedAt: now,
      reopenedBy: auth.user.id,
      reopenReason: input.reason,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });
  });
  return getMark(auth, id);
}

export async function correctMark(
  auth: AuthContext,
  id: string,
  input: CorrectInput,
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
  const header = await requireHeader(auth, id);
  const targetComponentId = input.entries[0]?.components[0]?.componentId ?? null;
  await assertCorrectionAllowed(header, targetComponentId);

  const result = await db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    await tx.execute(sql`select set_config('app.correction_mode', 'on', true)`);
    const changes = await applyEntries(tx, header, input.entries, auth.user.id, false, 'GRID', 'accepted');
    const now = new Date();
    await lifecycle.syncMarksheetLifecycle(tx, auth.user.schoolId, id, {
      version: sheet.version + 1,
      lastModifiedBy: auth.user.id,
      lastModifiedAt: now,
      updatedAt: now,
    });

    return { version: sheet.version + 1, requiresRepublish: true, changes: changes.length };
  });

  return result;
}

/* ------------------------------------------------------------------ */
/* Lightweight marks update requests                                    */
/* ------------------------------------------------------------------ */

function isCorrectableSheetStatus(status: string): boolean {
  return ['VERIFIED', 'PUBLISHED', 'APPROVED', 'COMPLETED'].includes(status);
}

/**
 * Corrections and update requests change accepted marks without moving an
 * evaluation's lifecycle state, so they follow the sheet-level compatibility
 * flag. Evaluation-level states still govern ordinary draft entry and submit.
 */
async function assertCorrectionAllowed(header: Header, componentId?: string | null) {
  const globalReason = assertGlobalEntryAllowed(header);
  if (globalReason) throw invalidState(globalReason);
  if (!isCorrectableSheetStatus(header.marksheet.status)) {
    throw invalidState('Only verified or published marks can be corrected.');
  }
  const window = entryWindowState(header, componentId);
  if (window.beforeStart) {
    throw invalidState(window.reason ?? 'Marks entry is not allowed at this time.');
  }
}

async function assertUpdateRequestTarget(header: Header, componentId?: string | null) {
  await assertCorrectionAllowed(header, componentId);
}

/** Cheap submit-time checks; the full validation runs again on acceptance. */
async function assertProposedEntries(tx: Tx, header: Header, entries: EntryInput[]) {
  const evaluationIds = new Set(
    entries.flatMap((entry) => entry.components.map((component) => component.componentId)),
  );
  if (evaluationIds.size !== 1) {
    throw validationError('Submit and approve marks updates one evaluation at a time.');
  }
  const rowIds = entries.map((entry) => entry.studentMarkId);
  if (new Set(rowIds).size !== rowIds.length) {
    throw validationError('Each student mark may only appear once in a request.');
  }
  const rows = await tx
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .where(
      and(
        eq(studentMarks.schoolId, header.marksheet.schoolId),
        eq(studentMarks.marksSheetId, header.marksheet.id),
        inArray(studentMarks.id, rowIds),
      ),
    );
  if (rows.length !== rowIds.length) {
    throw validationError('One or more student marks do not belong to this marksheet.');
  }

  const definitions = new Map(header.evaluations.map((component) => [component.id, component]));
  for (const entry of entries) {
    const provided = new Map<string, { obtainedMarks: number | null; status: MarksEntryComponentStatus }>();
    for (const component of entry.components) {
      if (provided.has(component.componentId)) {
        throw validationError('Each assessment component may only appear once per student.');
      }
      const definition = definitions.get(component.componentId);
      if (!definition) throw validationError('A mark component does not belong to this subject.');
      if (component.obtainedMarks !== null && component.obtainedMarks > moneyValue(definition.maxMarks)) {
        throw validationError(`${definition.name} cannot exceed ${moneyValue(definition.maxMarks)} marks.`);
      }
      // Legacy callers send only marks; a recorded mark means the evaluation happened.
      const status: MarksEntryComponentStatus =
        component.status ?? (component.obtainedMarks === null ? 'NOT_ENTERED' : 'PRESENT');
      if (status === 'PRESENT' && component.obtainedMarks === null) {
        throw validationError(`Enter ${definition.name} marks for every present evaluation.`);
      }
      if ((status === 'ABSENT' || status === 'EXEMPTED') && component.obtainedMarks !== null) {
        throw validationError('Absent and exempted evaluations cannot contain component marks.');
      }
      if (status === 'EXEMPTED' && !header.config.isOptional) {
        throw validationError('Only optional subjects can be marked exempted.');
      }
      provided.set(component.componentId, { obtainedMarks: component.obtainedMarks, status });
    }
    // A resolved row may mix Present/Absent evaluations, but none may be left open.
    if (entry.status === 'PRESENT' && [...provided.values()].some((item) => item.status === 'NOT_ENTERED')) {
      throw validationError('Enter or mark every evaluation before submitting the row.');
    }
  }
}

async function lockUpdateRequest(tx: Tx, schoolId: string, marksheetId: string, requestId: string) {
  const [row] = await tx
    .select()
    .from(marksUpdateRequests)
    .where(
      and(
        eq(marksUpdateRequests.schoolId, schoolId),
        eq(marksUpdateRequests.marksheetId, marksheetId),
        eq(marksUpdateRequests.id, requestId),
      ),
    )
    .for('update')
    .limit(1);
  if (!row) throw notFound('Update request not found.');
  return row;
}


/** Teacher or School Admin submits a proposed marks change. */
export async function createUpdateRequest(
  auth: AuthContext,
  id: string,
  input: { expectedVersion: number; reason: string; entries: EntryInput[] },
  meta: RequestMeta,
) {
  const header = await requireHeader(auth, id);
  const componentId = input.entries[0]?.components[0]?.componentId ?? null;
  await assertUpdateRequestTarget(header, componentId);

  return db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const lockedHeader = { ...header, marksheet: sheet };
    await assertUpdateRequestTarget(lockedHeader, componentId);
    await assertProposedEntries(tx, lockedHeader, input.entries);
    const proposedEntries = await captureBeforeEntries(tx, auth.user.schoolId, input.entries);

    const [request] = await tx
      .insert(marksUpdateRequests)
      .values({
        schoolId: auth.user.schoolId,
        marksheetId: id,
        requestedBy: auth.user.id,
        reason: input.reason,
        proposedEntries,
        status: 'SUBMITTED',
        submittedAt: new Date(),
      })
      .returning();
    if (!request) throw new Error('Failed to create update request');



    return {
      id: request.id,
      status: request.status,
      submittedBy: request.requestedBy,
      submittedAt: request.submittedAt.toISOString(),
      marksheetVersion: sheet.version,
    };
  });
}

export async function listUpdateRequests(auth: AuthContext, id: string) {
  await requireHeader(auth, id);
  const requester = alias(users, 'update_request_requester');
  const processor = alias(users, 'update_request_processor');
  const rows = await db
    .select({
      request: marksUpdateRequests,
      submittedByName: requester.fullName,
      processedByName: processor.fullName,
    })
    .from(marksUpdateRequests)
    .leftJoin(
      requester,
      and(eq(requester.schoolId, marksUpdateRequests.schoolId), eq(requester.id, marksUpdateRequests.requestedBy)),
    )
    .leftJoin(
      processor,
      and(eq(processor.schoolId, marksUpdateRequests.schoolId), eq(processor.id, marksUpdateRequests.processedBy)),
    )
    .where(and(eq(marksUpdateRequests.schoolId, auth.user.schoolId), eq(marksUpdateRequests.marksheetId, id)))
    .orderBy(desc(marksUpdateRequests.submittedAt));
  return rows.map((row) => ({
    id: row.request.id,
    status: row.request.status,
    version: row.request.version,
    reason: row.request.reason,
    proposedEntryCount: row.request.proposedEntries.length,
    proposedEntries: row.request.proposedEntries,
    submittedBy: row.request.requestedBy,
    submittedByName: row.submittedByName,
    submittedAt: row.request.submittedAt.toISOString(),
    processedBy: row.request.processedBy,
    processedByName: row.processedByName,
    processedAt: row.request.processedAt?.toISOString() ?? null,
    processingNote: row.request.processingNote,
  }));
}

/** School Admin accepts: validate again, then apply proposed marks transactionally. */
export async function acceptUpdateRequest(
  auth: AuthContext,
  id: string,
  requestId: string,
  input: { expectedVersion: number; note?: string | null },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can accept marks update requests.');
  }
  const header = await requireHeader(auth, id);

  return db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const request = await lockUpdateRequest(tx, auth.user.schoolId, id, requestId);
    if (request.status !== 'SUBMITTED') throw invalidState('Only submitted update requests can be accepted.');
    const lockedHeader = { ...header, marksheet: sheet };
    const componentId = request.proposedEntries[0]?.components[0]?.componentId ?? null;
    await assertUpdateRequestTarget(lockedHeader, componentId);
    await assertProposedEntries(tx, lockedHeader, request.proposedEntries);

    // Published/verified marks are immutable for normal entry; corrections
    // must run with correction mode enabled in this transaction.
    await tx.execute(sql`select set_config('app.correction_mode', 'on', true)`);
    const changes = await applyEntries(
      tx,
      lockedHeader,
      request.proposedEntries,
      auth.user.id,
      true,
      'GRID',
      'accepted',
    );
    // An accepted update request applies the requester's proposal; clear only
    // that user's workspace, never another user's private draft.
    const clearedDrafts = await clearDrafts(
      tx,
      auth.user.schoolId,
      id,
      request.requestedBy,
      await readDraftSnapshot(tx, auth.user.schoolId, id, request.requestedBy),
    );

    const now = new Date();
    await tx
      .update(marksSheets)
      .set({
        version: sheet.version + 1,
        lastModifiedBy: auth.user.id,
        lastModifiedAt: now,
        updatedAt: now,
      })
      .where(and(eq(marksSheets.schoolId, auth.user.schoolId), eq(marksSheets.id, id)));
    await tx
      .update(marksUpdateRequests)
      .set({
        status: 'ACCEPTED',
        processedBy: auth.user.id,
        processedAt: now,
        processingNote: input.note ?? null,
        version: request.version + 1,
        updatedAt: now,
      })
      .where(and(eq(marksUpdateRequests.schoolId, auth.user.schoolId), eq(marksUpdateRequests.id, requestId)));


    return {
      requestId,
      status: 'ACCEPTED' as const,
      submittedBy: request.requestedBy,
      processedBy: auth.user.id,
      version: sheet.version + 1,
      requiresRepublish: true,
      changes: changes.length,
    };
  });
}

export async function rejectUpdateRequest(
  auth: AuthContext,
  id: string,
  requestId: string,
  input: { expectedVersion: number; reason: string },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') {
    throw forbidden('Only School Admin can reject marks update requests.');
  }
  const header = await requireHeader(auth, id);

  return db.transaction(async (tx) => {
    const sheet = await lockMarksheet(tx, auth.user.schoolId, id);
    assertVersion(sheet.version, input.expectedVersion);
    const request = await lockUpdateRequest(tx, auth.user.schoolId, id, requestId);
    if (request.status !== 'SUBMITTED') throw invalidState('Only submitted update requests can be rejected.');
    const now = new Date();
    const clearedDrafts = await clearDrafts(
      tx,
      auth.user.schoolId,
      id,
      request.requestedBy,
      await readDraftSnapshot(tx, auth.user.schoolId, id, request.requestedBy),
    );

    await tx
      .update(marksUpdateRequests)
      .set({
        status: 'REJECTED',
        processedBy: auth.user.id,
        processedAt: now,
        processingNote: input.reason,
        version: request.version + 1,
        updatedAt: now,
      })
      .where(and(eq(marksUpdateRequests.schoolId, auth.user.schoolId), eq(marksUpdateRequests.id, requestId)));
    await tx
      .update(marksSheets)
      .set({ lastModifiedBy: auth.user.id, lastModifiedAt: now, updatedAt: now })
      .where(and(eq(marksSheets.schoolId, auth.user.schoolId), eq(marksSheets.id, id)));


    return {
      requestId,
      status: 'REJECTED' as const,
      submittedBy: request.requestedBy,
      processedBy: auth.user.id,
      marksheetVersion: sheet.version,
    };
  });
}

/** Admin-only marks entry deadline. It is a config setting, not a marks write. */
export async function setMarkEntryWindow(
  auth: AuthContext,
  id: string,
  input: { marksEntryEndAt: string | null },
  meta: RequestMeta,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
  const header = await examRepo.findMarksheetHeader(auth.user.schoolId, id);
  if (!header) throw notFound('Mark entry not found.');

  const end = input.marksEntryEndAt ? new Date(input.marksEntryEndAt) : null;
  if (end && Number.isNaN(end.getTime())) {
    throw validationError('Enter a valid marks entry deadline.');
  }
  const windowState = computeMarksEntryWindow(header.evaluations, end);
  if (end && windowState.start && end <= windowState.start) {
    throw validationError('The marks entry deadline must be after the exam end time.');
  }

  const before = header.config.marksEntryEndAt?.toISOString() ?? null;
  const after = end?.toISOString() ?? null;
  await db.transaction(async (tx) => {
    await tx
      .update(examSubjectConfigurations)
      .set({ marksEntryEndAt: end, updatedAt: new Date() })
      .where(
        and(
          eq(examSubjectConfigurations.schoolId, auth.user.schoolId),
          eq(examSubjectConfigurations.id, header.config.id),
        ),
      );

  });

  return {
    marksEntryEndAt: after,
    marksEntryWindow: {
      opensAt: windowState.start?.toISOString() ?? null,
      closesAt: after,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Spreadsheet import                                                   */
/* ------------------------------------------------------------------ */

interface ImportStudent {
  studentId: string;
  rollNumber: string | null;
  fullName: string;
}

function groupStudentsByName(rows: ImportStudent[]): Map<string, ImportStudent[]> {
  const grouped = new Map<string, ImportStudent[]>();
  for (const row of rows) {
    const key = row.fullName.trim().toLowerCase();
    const matches = grouped.get(key) ?? [];
    matches.push(row);
    grouped.set(key, matches);
  }
  return grouped;
}

/** Roll number is primary; student name resolves rows for students without a roll. */
function matchImportStudent(
  row: MarksImportRow,
  byRoll: Map<string, ImportStudent>,
  byName: Map<string, ImportStudent[]>,
): ImportStudent | null {
  const byRollMatch = row.rollNumber ? byRoll.get(row.rollNumber) : undefined;
  if (byRollMatch) return byRollMatch;
  const matches = row.studentName ? byName.get(row.studentName.trim().toLowerCase()) ?? [] : [];
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Validate the whole marksheet batch, then apply every row inside one
 * transaction. The marksheet version read during validation is rechecked by
 * applyMarksImport when it locks the sheet.
 */
export async function importMarks(
  auth: AuthContext,
  marksheetId: string,
  input: MarksImportBody,
  meta: RequestMeta,
): Promise<BulkImportResult> {
  const header = await examRepo.findMarksheetHeader(auth.user.schoolId, marksheetId);
  if (!header) throw notFound('Marksheet not found.');

  if (auth.user.role === 'TEACHER') {
    const authorized = await examRepo.isExamTeacherAuthorized(
      auth.user.schoolId,
      auth.user.id,
      header.marksheet.id,
    );
    if (!authorized) throw forbidden('You are not authorized to import this marksheet.');
    if (input.partial !== true) {
      throw forbidden('Teachers can only import a single subject and evaluation.');
    }
  }

  if (header.examStatus === 'LOCKED') {
    throw invalidState('Results are published. Unpublish them before importing marks.');
  }
  if (header.config.status !== 'ACTIVE') {
    throw invalidState('This subject is not active for the examination.');
  }
  const lifecycleRows = await lifecycle.listEvaluationLifecycle(
    db,
    auth.user.schoolId,
    header.marksheet.id,
  );
  // A freshly configured marksheet may not have lifecycle rows yet. Treat a
  // missing row as DRAFT instead of rejecting the first import outright; the
  // transaction in applyMarksImport materializes the rows before writing.
  const lifecycleByComponent = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, row]),
  );
  const evaluationStatuses = header.evaluations.map((component) =>
    lifecycle.asEvaluationStatus(lifecycleByComponent.get(component.id)?.status),
  );
  const canRedraftApproved =
    auth.user.role === 'SCHOOL_ADMIN' &&
    evaluationStatuses.some((status) => lifecycle.isApprovedEvaluationStatus(status));
  const allowedStatus = evaluationStatuses.some((status) =>
    ['DRAFT', 'REJECTED', 'SUBMITTED'].includes(status),
  );
  if (!allowedStatus && !canRedraftApproved) {
    throw invalidState('Only draft, submitted, rejected, or approved marks can receive an import.');
  }

  const [components, students] = await Promise.all([
    examRepo.listMarksheetComponents(auth.user.schoolId, header.config.id),
    examRepo.listEligibleStudents(
      auth.user.schoolId,
      header.academicYearId,
      header.classId,
      header.config.subjectId,
      header.config.isOptional,
    ),
  ]);
  if (components.length === 0) {
    throw invalidState('This subject has no evaluations configured.');
  }

  const componentMap = new Map(components.map((component) => [component.id, component]));
  const normalized: ImportStudent[] = students.map((row) => ({
    studentId: row.studentId,
    rollNumber: row.rollNumber,
    fullName: row.fullName,
  }));
  const byRoll = new Map(
    normalized
      .filter((row): row is ImportStudent & { rollNumber: string } => row.rollNumber !== null)
      .map((row) => [row.rollNumber, row]),
  );
  const byName = groupStudentsByName(normalized);

  const parsed = parseRowsWithSchema(input.rows, marksImportRowSchema);
  const errors: ImportRowError[] = [
    ...parsed.errors,
    ...(auth.user.role === 'TEACHER' ? teacherMarksImportErrors(parsed.rows) : []),
  ];

  addDuplicateErrors(
    parsed.rows.filter((row): row is MarksImportRow & { rollNumber: string } => row.rollNumber !== null),
    (row) => row.rollNumber,
    'rollNumber',
    'Roll number',
    dataOf,
    errors,
  );

  for (const row of parsed.rows) {
    const rowNumber = dataOf(row);
    const student = matchImportStudent(row, byRoll, byName);
    if (!student) {
      errors.push({
        row: rowNumber,
        column: row.studentName ? 'studentName' : 'rollNumber',
        code: 'NOT_ELIGIBLE',
        message: 'This student is not eligible for the marksheet.',
      });
      continue;
    }
    if (row.rollNumber && student.rollNumber && row.rollNumber !== student.rollNumber) {
      errors.push({
        row: rowNumber,
        column: 'rollNumber',
        code: 'MISMATCH',
        message: `Roll number does not match ${student.fullName}.`,
      });
    }
    if (row.studentName.trim().toLowerCase() !== student.fullName.trim().toLowerCase()) {
      errors.push({
        row: rowNumber,
        column: 'studentName',
        code: 'MISMATCH',
        message: `Student name does not match ${student.fullName}.`,
      });
    }

    const provided = new Map<string, number | null>();
    for (const component of row.components) {
      if (provided.has(component.componentId)) {
        errors.push({
          row: rowNumber,
          column: 'components',
          code: 'DUPLICATE_ROW',
          message: 'Each assessment component may only appear once per row.',
        });
      }
      const definition = componentMap.get(component.componentId);
      if (!definition) {
        errors.push({
          row: rowNumber,
          column: 'components',
          code: 'NOT_FOUND',
          message: 'A component does not belong to this examination subject.',
        });
        continue;
      }
      if (component.obtainedMarks !== null) {
        const max = Number(definition.maxMarks);
        if (component.obtainedMarks > max) {
          errors.push({
            row: rowNumber,
            column: definition.name,
            code: 'OUT_OF_BOUNDS',
            message: `${definition.name} cannot exceed ${max} marks.`,
          });
        }
      }
      provided.set(component.componentId, component.obtainedMarks);
    }

    if (row.status === 'EXEMPTED' && !header.config.isOptional) {
      errors.push({
        row: rowNumber,
        column: 'status',
        code: 'INVALID_ROW',
        message: 'Only optional subjects can be marked exempted.',
      });
    }

    if (row.status === 'PRESENT') {
      if (provided.size === 0) {
        errors.push({
          row: rowNumber,
          column: 'components',
          code: 'COMPONENT_REQUIRED',
          message: 'Enter marks for at least one evaluation.',
        });
      }
    } else {
      for (const [componentId, value] of provided) {
        if (value !== null) {
          const name = componentMap.get(componentId)?.name ?? 'component';
          errors.push({
            row: rowNumber,
            column: name,
            code: 'INVALID_ROW',
            message: 'Absent and exempted rows cannot contain component marks.',
          });
        }
      }
    }
  }

  rejectOnRowErrors(errors);

  const entries: MarksImportEntry[] = parsed.rows.map((row) => {
    const student = matchImportStudent(row, byRoll, byName);
    if (!student) {
      throw notFound(`Student ${row.studentName} is no longer eligible for this marksheet.`);
    }
    return {
      studentId: student.studentId,
      status: row.status,
      components: row.components,
      note: row.note,
    };
  });

  // Every UI layout exports one evaluation at a time. If the sheet does not
  // carry every configured evaluation, treat it as a partial update instead of
  // demanding marks for evaluations the user never exported.
  const providedComponentIds = new Set(
    parsed.rows.flatMap((row) => row.components.map((component) => component.componentId)),
  );
  const statusByComponent = new Map(
    lifecycleRows.map((row) => [row.assessmentComponentId, lifecycle.asEvaluationStatus(row.status)]),
  );
  const blockedImportComponents = [...providedComponentIds].filter((componentId) => {
    const status = statusByComponent.get(componentId) ?? 'DRAFT';
    if (canRedraftApproved && lifecycle.isApprovedEvaluationStatus(status)) return false;
    return !['DRAFT', 'REJECTED'].includes(status);
  });
  if (blockedImportComponents.length > 0) {
    throw invalidState('Submitted or approved evaluations cannot be re-imported while awaiting approval.');
  }
  const effectivePartial =
    input.partial === true || components.some((component) => !providedComponentIds.has(component.id));

  const importedRows = await db.transaction(async (tx) => {
    const result = await applyMarksImport(
      tx,
      header,
      entries,
      auth.user.id,
      header.marksheet.version,
      effectivePartial,
      canRedraftApproved,
    );

    return result.processed;
  });

  return {
    type: 'MARKS',
    totalRows: input.rows.length,
    importedRows,
    marksheetId: header.marksheet.id,
    errors: [],
  };
}
