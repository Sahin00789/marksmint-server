import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  academicYears,
  assessmentComponents,
  examClassConfigurations,
  examEvaluations,
  examinations,
  examHallRooms,
  examSubjectConfigurations,
  examTeacherAssignments,
  marksSheets,
  marksUpdateRequests,
  resultPublications,
  studentMarkComponentDrafts,
  studentMarkComponents,
  studentMarkDrafts,
  studentMarks,
  type MarksSheet,
} from '../../db/schema/index.js';
import { isUniqueViolation } from '../../shared/database.js';
import {
  AppError,
  duplicate,
  forbidden,
  invalidState,
  notFound,
  validationError,
} from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import {
  CalculationError,
  calculateExamResult,
  type CalculationSubjectInput,
  type GradingBandInput,
} from '../results/result.calculator.js';
import { EXAM_RESULT_RULES } from '../results/result.policy.js';
import * as repo from './examinations.repository.js';
import * as markLifecycle from '../marks/marks.evaluation.service.js';
import type {
  CreateExamInput,
  CreateSubjectConfigInput,
  ExamEvaluationInput,
  SubjectEvaluationInput,
  UpdateEvaluationDeadlinesInput,
  UpdateExamInput,
  UpdateSubjectConfigInput,
} from './examinations.schemas.js';

type ExamSummaryRow = Awaited<ReturnType<typeof repo.listExaminations>>[number];
type ExamEvaluationRow = Awaited<ReturnType<typeof repo.listExamEvaluations>>[number];
type SubjectConfigRow = Awaited<ReturnType<typeof repo.listSubjectConfigs>>[number];
type MarksheetRow = Awaited<ReturnType<typeof repo.listMarksheetsForExam>>[number];
type ExamSummaryClassConfig = Awaited<ReturnType<typeof repo.listClassConfigsForExams>>[number];
type ExamSummarySubjectRow = Awaited<ReturnType<typeof repo.listSubjectConfigsForExams>>[number];
type ExamSummarySheet = Awaited<ReturnType<typeof repo.listMarksheetsForExams>>[number];
type ExamSummaryEvaluation = Awaited<ReturnType<typeof repo.listExamEvaluationsForExams>>[number];

function groupBy<T, K>(items: T[], key: (item: T) => K) {
  const grouped = new Map<K, T[]>();
  for (const item of items) {
    const itemKey = key(item);
    const bucket = grouped.get(itemKey);
    if (bucket) bucket.push(item);
    else grouped.set(itemKey, [item]);
  }
  return grouped;
}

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

function parseDeadline(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sumMoney(values: number[]): number {
  return values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100;
}

function serializeExamEvaluation(row: ExamEvaluationRow) {
  return { type: row.evaluationType };
}

function describeEvaluation(item: ExamEvaluationInput) {
  return { type: item.type };
}

function validateExamEvaluations(items: ExamEvaluationInput[]) {
  if (items.length === 0) {
    throw validationError('Turn on at least one evaluation type.');
  }
  const types = new Set<string>();
  for (const item of items) {
    if (types.has(item.type)) {
      throw validationError(`Evaluation type ${item.type} may only be added once.`);
    }
    types.add(item.type);
  }
}

function evaluationLabel(type: ExamEvaluationInput['type']) {
  return type === 'WRITTEN' ? 'Written' : 'Oral';
}

function describeSubjectEvaluation(item: SubjectEvaluationInput) {
  return {
    type: item.type,
    fullMarks: item.fullMarks,
    examDate: item.examDate,
    startTime: item.startTime,
    endTime: item.endTime,
  };
}

/** Every evaluation enabled on the exam must be configured for the subject. */
function assertSubjectEvaluations(
  enabled: Set<string>,
  evaluations: SubjectEvaluationInput[],
  year: { startDate: string; endDate: string },
) {
  const requested = evaluations.map((item) => item.type);
  if (requested.length !== enabled.size || requested.some((type) => !enabled.has(type))) {
    throw validationError('Set full marks and a schedule for every enabled evaluation type.');
  }
  // The exam window is derived from these dates, so the academic year is the
  // only independent bound a scheduled evaluation can be checked against.
  for (const item of evaluations) {
    if (!item.examDate) continue;
    if (item.examDate < year.startDate || item.examDate > year.endDate) {
      throw validationError(`The ${evaluationLabel(item.type)} date must fall within the academic year.`, [
        { path: 'evaluations', message: `Use dates between ${year.startDate} and ${year.endDate}.` },
      ]);
    }
  }
}

async function validateSubjectEvaluations(
  schoolId: string,
  examinationId: string,
  evaluations: SubjectEvaluationInput[],
  year: { startDate: string; endDate: string },
) {
  const enabledRows = await repo.listExamEvaluations(schoolId, examinationId);
  assertSubjectEvaluations(
    new Set(enabledRows.map((row) => row.evaluationType)),
    evaluations,
    year,
  );
}

function serializeExamSummary(
  row: ExamSummaryRow,
  counts: {
    classCount: number;
    subjectCount: number;
    marksheetCount: number;
    verifiedCount: number;
  },
  evaluations: ExamEvaluationInput[],
  classes: ExamSummaryClass[],
) {
  return {
    id: row.exam.id,
    name: row.exam.name,
    academicYearId: row.exam.academicYearId,
    academicYearName: row.academicYearName,
    sequenceNumber: row.exam.sequenceNumber,
    startDate: row.examStartDate,
    endDate: row.examEndDate,
    description: row.exam.description,
    evaluations,
    status: row.exam.status,
    classCount: counts.classCount,
    subjectCount: counts.subjectCount,
    marksheetCount: counts.marksheetCount,
    verifiedCount: counts.verifiedCount,
    classes,
    createdAt: row.exam.createdAt.toISOString(),
    updatedAt: row.exam.updatedAt.toISOString(),
  };
}

interface ExamSummaryClass {
  id: string;
  classId: string;
  className: string;
  classLevel: number;
  subjects: Array<{
    id: string;
    subjectId: string;
    subjectName: string;
    subjectCode: string | null;
    assignedTeacherId: string | null;
    assignedTeacherName: string | null;
    evaluations: ReturnType<typeof subjectEvaluationsPayload>;
  }>;
}

function examSummary(
  row: ExamSummaryRow,
  classConfigs: ExamSummaryClassConfig[],
  subjectRows: ExamSummarySubjectRow[],
  sheets: ExamSummarySheet[],
  components: Array<typeof assessmentComponents.$inferSelect>,
  evaluations: ExamSummaryEvaluation[],
) {
  const componentsByConfig = groupBy(components, (component) => component.examSubjectConfigurationId);
  const subjectsByClass = groupBy(subjectRows, (subject) => subject.config.examClassConfigurationId);
  const classes: ExamSummaryClass[] = classConfigs.map((classConfig) => ({
    id: classConfig.id,
    classId: classConfig.classId,
    className: classConfig.className,
    classLevel: classConfig.classLevel,
    subjects: (subjectsByClass.get(classConfig.id) ?? []).map((subject) => ({
      id: subject.config.id,
      subjectId: subject.config.subjectId,
      subjectName: subject.subjectName,
      subjectCode: subject.subjectCode,
      assignedTeacherId: subject.config.assignedTeacherId,
      assignedTeacherName: subject.teacherName,
      evaluations: subjectEvaluationsPayload(componentsByConfig.get(subject.config.id) ?? []),
    })),
  }));
  return serializeExamSummary(
    row,
    {
      classCount: classConfigs.length,
      subjectCount: subjectRows.length,
      marksheetCount: sheets.length,
      verifiedCount: sheets.filter((sheet) => sheet.marksheet.status === 'VERIFIED').length,
    },
    evaluations.map(serializeExamEvaluation),
    classes,
  );
}

async function getAcademicYear(schoolId: string, academicYearId: string) {
  const [year] = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, academicYearId)))
    .limit(1);
  return year ?? null;
}

async function validateGradingScheme(schoolId: string, gradingSchemeId: string) {
  const scheme = await repo.findGradingScheme(schoolId, gradingSchemeId);
  if (!scheme) throw notFound('Grading scheme not found.');
  if (scheme.status !== 'ACTIVE') throw validationError('Select an active grading scheme.');
  return scheme;
}

async function validateTeacherForSubject(
  schoolId: string,
  academicYearId: string,
  teacherId: string,
  classId: string,
  subjectId: string,
) {
  const teacher = await repo.findTeacher(schoolId, teacherId);
  if (!teacher) throw notFound('Teacher not found.');
  if (teacher.role !== 'TEACHER' || teacher.status !== 'ACTIVE') {
    throw validationError('Select an active teacher.');
  }
  const assigned = await repo.hasActiveSubjectAssignment(
    schoolId,
    academicYearId,
    teacherId,
    classId,
    subjectId,
  );
  if (!assigned) {
    throw validationError(
      'The teacher must hold an active subject assignment for this class and subject before exam authorization.',
    );
  }
}

async function ensureMarksheet(
  executor: DbExecutor,
  schoolId: string,
  configId: string,
): Promise<MarksSheet> {
  const [existing] = await executor
    .select()
    .from(marksSheets)
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.examSubjectConfigurationId, configId)))
    .limit(1);
  if (existing) return existing;
  const [created] = await executor
    .insert(marksSheets)
    .values({ schoolId, examSubjectConfigurationId: configId })
    .returning();
  if (!created) throw new Error('Failed to create marksheet');
  const components = await repo.listComponents(schoolId, [configId]);
  await markLifecycle.ensureEvaluationLifecycle(
    executor,
    schoolId,
    created.id,
    components.map((component) => component.id),
  );
  return created;
}

async function requireExam(schoolId: string, id: string) {
  const row = await repo.findExamination(schoolId, id);
  if (!row) throw notFound('Examination not found.');
  return row;
}

async function requireSubjectConfig(schoolId: string, id: string) {
  const row = await repo.findSubjectConfig(schoolId, id);
  if (!row) throw notFound('Exam subject configuration not found.');
  return row;
}

/** Aggregate the per-evaluation windows into the subject window used by admit cards. */
function scheduleFromEvaluations(
  rows: Array<typeof assessmentComponents.$inferSelect>,
): { examDate: string; startTime: string; endTime: string } | null {
  const scheduled = rows.filter((row) => row.examDate && row.startTime && row.endTime);
  if (scheduled.length === 0) return null;
  return {
    examDate: scheduled[0]!.examDate!,
    startTime: scheduled[0]!.startTime!.slice(0, 5),
    endTime: scheduled[0]!.endTime!.slice(0, 5),
  };
}

function componentPayload(
  rows: Array<typeof assessmentComponents.$inferSelect>,
) {
  return rows.map((component) => ({
    id: component.id,
    name: component.name,
    type: component.componentType,
    maxMarks: moneyValue(component.maxMarks),
    examDate: component.examDate,
    startTime: component.startTime?.slice(0, 5) ?? null,
    endTime: component.endTime?.slice(0, 5) ?? null,
    marksEntryDeadline: component.marksEntryDeadline?.toISOString() ?? null,
    displayOrder: component.displayOrder,
  }));
}

function subjectEvaluationsPayload(
  rows: Array<typeof assessmentComponents.$inferSelect>,
) {
  return rows
    .filter((row) => row.componentType === 'WRITTEN' || row.componentType === 'ORAL')
    .map((row) => ({
      type: row.componentType as 'WRITTEN' | 'ORAL',
      fullMarks: moneyValue(row.maxMarks),
      examDate: row.examDate ?? '',
      startTime: row.startTime?.slice(0, 5) ?? '',
      endTime: row.endTime?.slice(0, 5) ?? '',
      marksEntryDeadline: row.marksEntryDeadline?.toISOString() ?? null,
    }));
}

function subjectConfigPayload(
  row: SubjectConfigRow,
  components: Array<typeof assessmentComponents.$inferSelect>,
  assignments: Awaited<ReturnType<typeof repo.listExamTeacherAssignments>>,
  sheet: MarksheetRow | undefined,
  statusCounts: Map<string, Map<string, number>>,
  totalStudents: number,
) {
  const sheetCounts = sheet ? statusCounts.get(sheet.marksheet.id) : undefined;
  const present = sheetCounts?.get('PRESENT') ?? 0;
  const absent = sheetCounts?.get('ABSENT') ?? 0;
  const exempted = sheetCounts?.get('EXEMPTED') ?? 0;
  const notEntered = sheetCounts?.get('NOT_ENTERED') ?? 0;
  const hasMarks = sheet ? present + absent + exempted > 0 : false;

  return {
    id: row.config.id,
    subjectId: row.config.subjectId,
    subjectName: row.subjectName,
    subjectCode: row.subjectCode,
    classId: row.classId,
    className: row.className,
    fullMarks: sumMoney(components.map((component) => moneyValue(component.maxMarks))),
    gradingSchemeId: row.config.gradingSchemeId,
    gradingSchemeName: row.gradingSchemeName,
    isOptional: row.config.isOptional,
    countInAggregate: row.config.countInAggregate,
    assignedTeacherId: row.config.assignedTeacherId,
    assignedTeacherName: row.teacherName,
    displayOrder: row.config.displayOrder,
    createdAt: row.config.createdAt.toISOString(),
    status: row.config.status,
    evaluations: subjectEvaluationsPayload(components),
    schedule: scheduleFromEvaluations(components),
    hasMarks,
    components: componentPayload(components),
    additionalTeachers: assignments.map((assignment) => ({
      id: assignment.id,
      teacherId: assignment.teacherId,
      teacherName: assignment.teacherName,
      teacherEmail: assignment.teacherEmail,
      createdAt: assignment.createdAt.toISOString(),
    })),
    marksheet: sheet
      ? {
          id: sheet.marksheet.id,
          status: sheet.marksheet.status,
          version: sheet.marksheet.version,
          totalStudents,
          enteredCount: present,
          absentCount: absent,
          exemptedCount: exempted,
          notEnteredCount: notEntered,
          lastModifiedAt: sheet.marksheet.lastModifiedAt?.toISOString() ?? null,
          updatedAt: sheet.marksheet.updatedAt.toISOString(),
        }
      : null,
  };
}

function progressFromDetail(
  classes: Array<{ classId: string; className: string; classNameLevel?: number; subjects: Array<Record<string, unknown>>; publication: Record<string, unknown> }>,
) {
  const subjects = classes.flatMap((item) => item.subjects as Array<{
    marksheetId?: string | null;
    status?: string | null;
    lastModifiedAt?: string | null;
  }>);
  const counts = {
    marksheets: subjects.length,
    notStarted: 0,
    draft: 0,
    submitted: 0,
    verified: 0,
    published: 0,
    publishedClasses: 0,
    totalClasses: classes.length,
  };
  for (const subject of subjects) {
    if (!subject.marksheetId) {
      counts.notStarted += 1;
    } else if (subject.status === 'DRAFT') {
      counts.draft += 1;
    } else if (subject.status === 'SUBMITTED') {
      counts.submitted += 1;
    } else if (subject.status === 'VERIFIED') {
      counts.verified += 1;
    } else if (subject.status === 'PUBLISHED') {
      counts.published += 1;
    }
  }
  counts.publishedClasses = classes.filter(
    (item) => item.publication.status === 'PUBLISHED',
  ).length;
  return { classes, totals: counts };
}

export async function listExaminations(
  auth: AuthContext,
  query: { academicYearId?: string; classId?: string; status?: 'UNLOCKED' | 'LOCKED'; q?: string },
) {
  const schoolId = auth.user.schoolId;
  const rows = await repo.listExaminations(
    schoolId,
    query,
    auth.user.role === 'TEACHER' ? auth.user.id : undefined,
  );
  if (rows.length === 0) return [];
  const examinationIds = rows.map((row) => row.exam.id);
  const [classConfigs, subjectRows, sheets, evaluations] = await Promise.all([
    repo.listClassConfigsForExams(schoolId, examinationIds),
    repo.listSubjectConfigsForExams(schoolId, examinationIds),
    repo.listMarksheetsForExams(schoolId, examinationIds),
    repo.listExamEvaluationsForExams(schoolId, examinationIds),
  ]);
  const components = await repo.listComponents(
    schoolId,
    subjectRows.map((subject) => subject.config.id),
  );
  const classConfigsByExam = groupBy(classConfigs, (item) => item.examId);
  const subjectsByExam = groupBy(subjectRows, (item) => item.examId);
  const sheetsByExam = groupBy(sheets, (item) => item.examId);
  const evaluationsByExam = groupBy(evaluations, (item) => item.examinationId);
  return rows.map((row) =>
    examSummary(
      row,
      classConfigsByExam.get(row.exam.id) ?? [],
      subjectsByExam.get(row.exam.id) ?? [],
      sheetsByExam.get(row.exam.id) ?? [],
      components,
      evaluationsByExam.get(row.exam.id) ?? [],
    ),
  );
}

export async function getExamination(auth: AuthContext, id: string) {
  const row = await requireExam(auth.user.schoolId, id);
  const schoolId = auth.user.schoolId;
  const teacherId = auth.user.role === 'TEACHER' ? auth.user.id : undefined;

  const [classConfigs, allSubjectRows, evaluationRows] = await Promise.all([
    repo.listClassConfigs(schoolId, id),
    repo.listSubjectConfigs(schoolId, id),
    repo.listExamEvaluations(schoolId, id),
  ]);

  let subjectRows = allSubjectRows;
  if (teacherId) {
    const allowed = new Set(await repo.listAuthorizedConfigIds(schoolId, teacherId, id));
    subjectRows = subjectRows.filter((subject) => allowed.has(subject.config.id));
  }

  const configIds = subjectRows.map((subject) => subject.config.id);
  const [components, assignments, sheets] = await Promise.all([
    repo.listComponents(schoolId, configIds),
    repo.listExamTeacherAssignments(schoolId, configIds),
    repo.listMarksheetsForExam(schoolId, id).then((rows) =>
      teacherId ? rows.filter((sheet) => configIds.includes(sheet.marksheet.examSubjectConfigurationId)) : rows,
    ),
  ]);
  const sheetIds = sheets.map((sheet) => sheet.marksheet.id);
  const [eligibleCounts, rawCounts] = await Promise.all([
    repo.countEligibleStudentsByConfigs(
      schoolId,
      subjectRows
        .filter((subject) => subject.config.status !== 'ARCHIVED')
        .map((subject) => ({
          configId: `${subject.classId}:${subject.config.subjectId}`,
          academicYearId: row.exam.academicYearId,
          classId: subject.classId,
          subjectId: subject.config.subjectId,
          isOptional: subject.config.isOptional,
        })),
    ),
    repo.listMarksheetStatusCounts(schoolId, sheetIds),
  ]);
  const statusCounts = new Map<string, Map<string, number>>();
  for (const count of rawCounts) {
    if (!statusCounts.has(count.marksheetId)) statusCounts.set(count.marksheetId, new Map());
    statusCounts.get(count.marksheetId)!.set(count.status, count.count);
  }

  const subjectsByClass = groupBy(subjectRows, (subject) => subject.classId);
  const componentsByConfig = groupBy(components, (component) => component.examSubjectConfigurationId);
  const assignmentsByConfig = groupBy(
    assignments,
    (assignment) => assignment.examSubjectConfigurationId,
  );
  const sheetsByConfig = new Map(
    sheets.map((sheet) => [sheet.marksheet.examSubjectConfigurationId, sheet]),
  );

  const classPayloads = classConfigs
    .filter(
      (classConfig) =>
        !teacherId || subjectRows.some((subject) => subject.classId === classConfig.classId),
    )
    .map((classConfig) => {
      const classSubjects = subjectsByClass.get(classConfig.classId) ?? [];
      const subjectsPayload = classSubjects.map((subject) => {
        const totalStudents =
          subject.config.status === 'ARCHIVED'
            ? 0
            : (eligibleCounts.get(`${subject.classId}:${subject.config.subjectId}`) ?? 0);
        return subjectConfigPayload(
          subject,
          componentsByConfig.get(subject.config.id) ?? [],
          assignmentsByConfig.get(subject.config.id) ?? [],
          sheetsByConfig.get(subject.config.id),
          statusCounts,
          totalStudents,
        );
      });
      return {
        id: classConfig.id,
        classId: classConfig.classId,
        className: classConfig.className,
        classLevel: classConfig.classLevel,
        createdAt: classConfig.createdAt.toISOString(),
        subjects: subjectsPayload,
        publication: {
          publicationId: null,
          status: 'UNPUBLISHED' as const,
          currentVersion: 0,
          publishedAt: null,
          staleSource: false,
        },
      };
    });

  const progress = progressFromDetail(classPayloads);

  return {
    id: row.exam.id,
    name: row.exam.name,
    academicYear: {
      id: row.exam.academicYearId,
      name: row.academicYearName,
      status: row.academicYearStatus,
    },
    sequenceNumber: row.exam.sequenceNumber,
    startDate: row.examStartDate,
    endDate: row.examEndDate,
    description: row.exam.description,
    evaluations: evaluationRows.map(serializeExamEvaluation),
    status: row.exam.status,
    classes: classPayloads,
    progress,
    createdAt: row.exam.createdAt.toISOString(),
    updatedAt: row.exam.updatedAt.toISOString(),
  };
}

export async function createExamination(
  auth: AuthContext,
  input: CreateExamInput,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const year = await getAcademicYear(schoolId, input.academicYearId);
  if (!year) throw notFound('Academic year not found.');
  if (year.status === 'CLOSED') {
    throw invalidState('Cannot create an examination in a closed academic year.');
  }
  validateExamEvaluations(input.evaluations);
  if (
    await repo.findExamBySequenceNumber(
      schoolId,
      input.academicYearId,
      input.sequenceNumber,
    )
  ) {
    throw duplicate('This sequence number is already used in the academic year.');
  }

  const uniqueClassIds = [...new Set(input.classIds)];
  if (uniqueClassIds.length !== input.classIds.length) {
    throw validationError('Each class may only be selected once.');
  }
  if (uniqueClassIds.length > 0) {
    const available = await Promise.all(
      uniqueClassIds.map((classId) =>
        repo.findAvailableClass(schoolId, input.academicYearId, classId),
      ),
    );
    for (const [index, row] of available.entries()) {
      if (!row) throw notFound(`Class ${uniqueClassIds[index]} not found.`);
      if (row.status !== 'ACTIVE') throw validationError(`Class ${row.name} is archived.`);
      if (row.subjectCount === 0) {
        throw validationError(
          `Class ${row.name} has no subjects configured for this academic year.`,
        );
      }
    }
  }

  try {
    const examId = await db.transaction(async (tx) => {
      const [exam] = await tx
        .insert(examinations)
        .values({
          schoolId,
          academicYearId: input.academicYearId,
          name: input.name,
          sequenceNumber: input.sequenceNumber,
          description: input.description ?? null,
          status: 'UNLOCKED',
          createdBy: auth.user.id,
        })
        .returning();
      if (!exam) throw new Error('Failed to create examination');

      await tx.insert(examEvaluations).values(
        input.evaluations.map((item) => ({
          schoolId,
          examinationId: exam.id,
          evaluationType: item.type,
        })),
      );

      if (uniqueClassIds.length > 0) {
        await tx.insert(examClassConfigurations).values(
          uniqueClassIds.map((classId) => ({
            schoolId,
            examinationId: exam.id,
            classId,
          })),
        );
      }


      return exam.id;
    });
    return getExamination(auth, examId);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('An examination with this name already exists for the academic year.');
    }
    throw error;
  }
}

export async function updateExamination(
  auth: AuthContext,
  id: string,
  input: UpdateExamInput,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireExam(schoolId, id);
  if (row.exam.status === 'LOCKED') {
    throw invalidState('Locked examinations cannot be edited. Unpublish the results first.');
  }

  const existingEvaluations = await repo.listExamEvaluations(schoolId, id);
  validateExamEvaluations(input.evaluations ?? existingEvaluations.map(serializeExamEvaluation));
  if (
    input.sequenceNumber !== undefined &&
    input.sequenceNumber !== row.exam.sequenceNumber &&
    (await repo.findExamBySequenceNumber(
      schoolId,
      row.exam.academicYearId,
      input.sequenceNumber,
      id,
    ))
  ) {
    throw duplicate('This sequence number is already used in the academic year.');
  }

  if (await repo.hasEnteredMarksForExam(schoolId, id)) {
    throw invalidState('Examination details cannot change after marks have been entered.');
  }

  try {
    await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(examinations)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.sequenceNumber !== undefined
            ? { sequenceNumber: input.sequenceNumber }
            : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        })
        .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, id)))
        .returning();
      if (!updated) throw notFound('Examination not found.');
      if (input.evaluations) {
        await tx
          .delete(examEvaluations)
          .where(
            and(
              eq(examEvaluations.schoolId, schoolId),
              eq(examEvaluations.examinationId, id),
            ),
          );
        await tx.insert(examEvaluations).values(
          input.evaluations.map((item) => ({
            schoolId,
            examinationId: id,
            evaluationType: item.type,
          })),
        );
      }

    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('An examination with this name already exists for the academic year.');
    }
    throw error;
  }

  return getExamination(auth, id);
}

export async function deleteExamination(
  auth: AuthContext,
  id: string,
  input: { name: string; reason?: string },
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireExam(schoolId, id);
  if (input.name.trim() !== row.exam.name) {
    throw validationError('The typed examination name does not match.', [
      { path: 'name', message: 'Type the examination name exactly.' },
    ]);
  }
  if (row.exam.status === 'LOCKED') {
    throw invalidState('Locked examinations cannot be deleted. Unpublish the results first.');
  }

  const [publication] = await db
    .select({ id: resultPublications.id })
    .from(resultPublications)
    .where(
      and(eq(resultPublications.schoolId, schoolId), eq(resultPublications.examinationId, id)),
    )
    .limit(1);
  if (publication) {
    throw invalidState('Examinations with published results cannot be deleted.');
  }
  if (await repo.hasEnteredMarksForExam(schoolId, id)) {
    throw invalidState('Examinations with entered marks cannot be deleted.');
  }

  const before = await getExamination(auth, id);
  await db.transaction(async (tx) => {
    const configs = await repo.listSubjectConfigs(schoolId, id);
    await deleteSubjectConfigTrees(
      tx,
      schoolId,
      configs.map((row) => row.config.id),
    );
    await tx
      .delete(examClassConfigurations)
      .where(
        and(
          eq(examClassConfigurations.schoolId, schoolId),
          eq(examClassConfigurations.examinationId, id),
        ),
      );
    await tx
      .delete(examHallRooms)
      .where(and(eq(examHallRooms.schoolId, schoolId), eq(examHallRooms.examinationId, id)));
    await tx
      .delete(examEvaluations)
      .where(and(eq(examEvaluations.schoolId, schoolId), eq(examEvaluations.examinationId, id)));
    await tx
      .delete(examinations)
      .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, id)));
  });

  return { id };
}

export async function addExamClass(
  auth: AuthContext,
  examId: string,
  classId: string,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireExam(schoolId, examId);
  if (row.exam.status === 'LOCKED') {
    throw invalidState('Classes cannot be added while results are published.');
  }
  const available = await repo.findAvailableClass(schoolId, row.exam.academicYearId, classId);
  if (!available) throw notFound('Class not found.');
  if (available.status !== 'ACTIVE') throw validationError('The class is archived.');
  if (available.subjectCount === 0) {
    throw validationError('The class has no subjects configured for this academic year.');
  }
  try {
    await db.transaction(async (tx) => {
      await tx.insert(examClassConfigurations).values({ schoolId, examinationId: examId, classId });

    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicate('That class is already part of this examination.');
    throw error;
  }
  return getExamination(auth, examId);
}

async function deleteMarksForSheetIds(
  tx: DbExecutor,
  schoolId: string,
  sheetIds: string[],
) {
  if (sheetIds.length === 0) return;
  const marks = await tx
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        inArray(studentMarks.marksSheetId, sheetIds),
      ),
    );
  const draftMarks = await tx
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        inArray(studentMarkDrafts.marksSheetId, sheetIds),
      ),
    );
  const markIds = marks.map((mark) => mark.id);
  const draftMarkIds = draftMarks.map((mark) => mark.id);
  const sheetIdList = sql.join(
    sheetIds.map((id) => sql`${id}`),
    sql`, `,
  );

  // Legacy marksheet lifecycle rows (revisions, correction requests and their
  // evaluation entries) also reference marksheets with RESTRICT. Break the
  // circular revision <-> correction-request links before the teardown.
  await tx.execute(
    sql`update marks_sheets set active_verified_revision_id = null
        where school_id = ${schoolId} and id in (${sheetIdList})`,
  );
  // Revisions are immutable once submitted; lift that guard only for the
  // reference-nulling below. DDL is transactional, so a rollback restores it.
  await tx.execute(
    sql`alter table marksheet_revisions disable trigger enforce_marksheet_revision_immutable_trigger`,
  );
  await tx.execute(
    sql`update marksheet_revisions set based_on_revision_id = null
        where school_id = ${schoolId}
          and based_on_revision_id in (
            select id from marksheet_revisions
            where school_id = ${schoolId} and marksheet_id in (${sheetIdList})
          )`,
  );
  await tx.execute(
    sql`update marksheet_revisions set correction_request_id = null
        where school_id = ${schoolId}
          and correction_request_id in (
            select id from mark_correction_requests
            where school_id = ${schoolId} and marksheet_id in (${sheetIdList})
          )`,
  );
  await tx.execute(
    sql`alter table marksheet_revisions enable trigger enforce_marksheet_revision_immutable_trigger`,
  );
  // Non-draft evaluation entries reject deletes unless correction mode is on.
  await tx.execute(sql`set local app.correction_mode = 'on'`);
  await tx.execute(
    sql`delete from evaluation_mark_entries
        where school_id = ${schoolId}
          and revision_id in (
            select id from marksheet_revisions
            where school_id = ${schoolId} and marksheet_id in (${sheetIdList})
          )`,
  );
  await tx.execute(sql`set local app.correction_mode = 'off'`);
  await tx.execute(
    sql`delete from mark_correction_requests
        where school_id = ${schoolId} and marksheet_id in (${sheetIdList})`,
  );
  await tx.execute(
    sql`delete from marksheet_revisions
        where school_id = ${schoolId} and marksheet_id in (${sheetIdList})`,
  );

  // Children of marksheets must go before their parents; every FK is RESTRICT.
  await tx
    .delete(marksUpdateRequests)
    .where(
      and(
        eq(marksUpdateRequests.schoolId, schoolId),
        inArray(marksUpdateRequests.marksheetId, sheetIds),
      ),
    );
  if (draftMarkIds.length > 0) {
    await tx
      .delete(studentMarkComponentDrafts)
      .where(
        and(
          eq(studentMarkComponentDrafts.schoolId, schoolId),
          inArray(studentMarkComponentDrafts.studentMarkId, draftMarkIds),
        ),
      );
    await tx
      .delete(studentMarkDrafts)
      .where(
        and(eq(studentMarkDrafts.schoolId, schoolId), inArray(studentMarkDrafts.id, draftMarkIds)),
      );
  }
  if (markIds.length > 0) {
    await tx
      .delete(studentMarkComponents)
      .where(
        and(
          eq(studentMarkComponents.schoolId, schoolId),
          inArray(studentMarkComponents.studentMarkId, markIds),
        ),
      );
    await tx
      .delete(studentMarks)
      .where(
        and(eq(studentMarks.schoolId, schoolId), inArray(studentMarks.id, markIds)),
      );
  }
  await tx
    .delete(marksSheets)
    .where(and(eq(marksSheets.schoolId, schoolId), inArray(marksSheets.id, sheetIds)));
}

async function deleteSubjectConfigTree(
  tx: DbExecutor,
  schoolId: string,
  configId: string,
) {
  const sheets = await tx
    .select({ id: marksSheets.id })
    .from(marksSheets)
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.examSubjectConfigurationId, configId)));
  await deleteMarksForSheetIds(
    tx,
    schoolId,
    sheets.map((sheet) => sheet.id),
  );
  await tx
    .delete(examTeacherAssignments)
    .where(
      and(
        eq(examTeacherAssignments.schoolId, schoolId),
        eq(examTeacherAssignments.examSubjectConfigurationId, configId),
      ),
    );
  // The deferred trigger rejects removing a configuration's last evaluation,
  // even when the configuration itself is being deleted. Suppress it only for
  // this atomic teardown; re-enabling inside the transaction is safe because
  // disabled triggers queue no events.
  await tx.execute(
    sql`ALTER TABLE assessment_components DISABLE TRIGGER assessment_components_required_check`,
  );
  await tx
    .delete(studentMarkComponentDrafts)
    .where(
      and(
        eq(studentMarkComponentDrafts.schoolId, schoolId),
        inArray(
          studentMarkComponentDrafts.assessmentComponentId,
          tx
            .select({ id: assessmentComponents.id })
            .from(assessmentComponents)
            .where(
              and(
                eq(assessmentComponents.schoolId, schoolId),
                eq(assessmentComponents.examSubjectConfigurationId, configId),
              ),
            ),
        ),
      ),
    );
  await tx
    .delete(assessmentComponents)
    .where(
      and(
        eq(assessmentComponents.schoolId, schoolId),
        eq(assessmentComponents.examSubjectConfigurationId, configId),
      ),
    );
  await tx
    .delete(examSubjectConfigurations)
    .where(and(eq(examSubjectConfigurations.schoolId, schoolId), eq(examSubjectConfigurations.id, configId)));
  await tx.execute(
    sql`ALTER TABLE assessment_components ENABLE TRIGGER assessment_components_required_check`,
  );
}

/**
 * Batch teardown for several subject configurations. The required-evaluation
 * trigger is disabled once around the whole teardown instead of once per
 * subject.
 */
export async function deleteSubjectConfigTrees(
  tx: DbExecutor,
  schoolId: string,
  configIds: string[],
) {
  if (configIds.length === 0) return;
  const sheets = await tx
    .select({ id: marksSheets.id })
    .from(marksSheets)
    .where(
      and(
        eq(marksSheets.schoolId, schoolId),
        inArray(marksSheets.examSubjectConfigurationId, configIds),
      ),
    );
  await deleteMarksForSheetIds(
    tx,
    schoolId,
    sheets.map((sheet) => sheet.id),
  );
  await tx
    .delete(examTeacherAssignments)
    .where(
      and(
        eq(examTeacherAssignments.schoolId, schoolId),
        inArray(examTeacherAssignments.examSubjectConfigurationId, configIds),
      ),
    );
  await tx.execute(
    sql`ALTER TABLE assessment_components DISABLE TRIGGER assessment_components_required_check`,
  );
  await tx
    .delete(studentMarkComponentDrafts)
    .where(
      and(
        eq(studentMarkComponentDrafts.schoolId, schoolId),
        inArray(
          studentMarkComponentDrafts.assessmentComponentId,
          tx
            .select({ id: assessmentComponents.id })
            .from(assessmentComponents)
            .where(
              and(
                eq(assessmentComponents.schoolId, schoolId),
                inArray(assessmentComponents.examSubjectConfigurationId, configIds),
              ),
            ),
        ),
      ),
    );
  await tx
    .delete(assessmentComponents)
    .where(
      and(
        eq(assessmentComponents.schoolId, schoolId),
        inArray(assessmentComponents.examSubjectConfigurationId, configIds),
      ),
    );
  await tx
    .delete(examSubjectConfigurations)
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        inArray(examSubjectConfigurations.id, configIds),
      ),
    );
  await tx.execute(
    sql`ALTER TABLE assessment_components ENABLE TRIGGER assessment_components_required_check`,
  );
}

export async function removeExamClass(
  auth: AuthContext,
  examId: string,
  classConfigId: string,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireExam(schoolId, examId);
  if (row.exam.status === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  const classConfig = await repo.findClassConfig(schoolId, classConfigId);
  if (!classConfig || classConfig.examinationId !== examId) {
    throw notFound('Exam class configuration not found.');
  }
  const hasMarks = await repo.hasEnteredMarksForClassConfig(schoolId, classConfigId);
  if (hasMarks) {
    throw invalidState('A class with entered marks cannot be removed from the examination.');
  }

  await db.transaction(async (tx) => {
    const configs = await tx
      .select({ id: examSubjectConfigurations.id })
      .from(examSubjectConfigurations)
      .where(
        and(
          eq(examSubjectConfigurations.schoolId, schoolId),
          eq(examSubjectConfigurations.examClassConfigurationId, classConfigId),
        ),
      );
    const configIds = configs.map((config) => config.id);
    await deleteSubjectConfigTrees(tx, schoolId, configIds);
    await tx
      .delete(examClassConfigurations)
      .where(and(eq(examClassConfigurations.schoolId, schoolId), eq(examClassConfigurations.id, classConfigId)));

  });
  return getExamination(auth, examId);
}

/** Adds several classes to an examination in one request. */
export async function addExamClassesBatch(
  auth: AuthContext,
  examId: string,
  classIds: string[],
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireExam(schoolId, examId);
  if (row.exam.status === 'LOCKED') {
    throw invalidState('Classes cannot be added while results are published.');
  }
  const uniqueIds = [...new Set(classIds)];
  const available = await repo.findAvailableClassesByIds(
    schoolId,
    row.exam.academicYearId,
    uniqueIds,
  );
  const byId = new Map(available.map((item) => [item.id, item]));
  for (const classId of uniqueIds) {
    const item = byId.get(classId);
    if (!item) throw notFound('Class not found.');
    if (item.status !== 'ACTIVE') throw validationError('The class is archived.');
    if (item.subjectCount === 0) {
      throw validationError('The class has no subjects configured for this academic year.');
    }
  }
  await db
    .insert(examClassConfigurations)
    .values(uniqueIds.map((classId) => ({ schoolId, examinationId: examId, classId })))
    .onConflictDoNothing();
  return getExamination(auth, examId);
}

export async function createSubjectConfiguration(
  auth: AuthContext,
  classConfigId: string,
  input: CreateSubjectConfigInput,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const classConfig = await repo.findClassConfig(schoolId, classConfigId);
  if (!classConfig) throw notFound('Exam class configuration not found.');
  if (classConfig.examStatus === 'LOCKED') {
    throw invalidState('Subjects cannot be configured while results are published.');
  }
  const candidates = await repo.listSubjectCandidates(
    schoolId,
    classConfig.academicYearId,
    classConfig.classId,
  );
  const candidate = candidates.find((subject) => subject.subjectId === input.subjectId);
  if (!candidate) {
    throw validationError('Select a subject offered by this class in the academic year.');
  }
  await validateGradingScheme(schoolId, input.gradingSchemeId);
  await validateSubjectEvaluations(
    schoolId,
    classConfig.examinationId,
    input.evaluations,
    { startDate: classConfig.academicYearStartDate, endDate: classConfig.academicYearEndDate },
  );
  if (input.assignedTeacherId) {
    await validateTeacherForSubject(
      schoolId,
      classConfig.academicYearId,
      input.assignedTeacherId,
      classConfig.classId,
      input.subjectId,
    );
  }

  const fullMarks = sumMoney(input.evaluations.map((item) => item.fullMarks));

  try {
    const configId = await db.transaction(async (tx) => {
      const [config] = await tx
        .insert(examSubjectConfigurations)
        .values({
          schoolId,
          examClassConfigurationId: classConfigId,
          subjectId: input.subjectId,
          gradingSchemeId: input.gradingSchemeId,
          isOptional: input.isOptional ?? candidate.isOptional,
          countInAggregate: candidate.countInAggregate,
          assignedTeacherId: input.assignedTeacherId ?? null,
          displayOrder: input.displayOrder ?? candidate.displayOrder,
          status: input.status ?? 'DRAFT',
          createdBy: auth.user.id,
        })
        .returning();
      if (!config) throw new Error('Failed to create subject configuration');
      await tx.insert(assessmentComponents).values(
        input.evaluations.map((evaluation, index) => ({
          schoolId,
          examSubjectConfigurationId: config.id,
          name: evaluationLabel(evaluation.type),
          componentType: evaluation.type,
          maxMarks: formatMoney(evaluation.fullMarks),
          examDate: evaluation.examDate || null,
          startTime: evaluation.startTime || null,
          endTime: evaluation.endTime || null,
          marksEntryDeadline: parseDeadline(evaluation.marksEntryDeadline),
          displayOrder: index,
        })),
      );
      if (config.status === 'ACTIVE') {
        await ensureMarksheet(tx, schoolId, config.id);
      }

      return config.id;
    });
    return getExamination(auth, classConfig.examinationId);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('That subject is already configured for this class in the examination.');
    }
    throw error;
  }
}

/**
 * Creates many subject configurations across one or more exam classes in a
 * single transaction. The client previously issued one request per subject and
 * each response rebuilt the entire examination detail.
 */
export async function createSubjectConfigurationsBatch(
  auth: AuthContext,
  examId: string,
  input: { configs: Array<CreateSubjectConfigInput & { classConfigId: string }> },
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const [exam, enabledRows] = await Promise.all([
    requireExam(schoolId, examId),
    repo.listExamEvaluations(schoolId, examId),
  ]);
  if (exam.exam.status === 'LOCKED') {
    throw invalidState('Subjects cannot be configured while results are published.');
  }

  const classConfigIds = [...new Set(input.configs.map((item) => item.classConfigId))];
  const classConfigs = await repo.findClassConfigsByIds(schoolId, classConfigIds);
  const classConfigById = new Map(classConfigs.map((row) => [row.id, row]));
  for (const classConfigId of classConfigIds) {
    const classConfig = classConfigById.get(classConfigId);
    if (!classConfig || classConfig.examinationId !== examId) {
      throw notFound('Exam class configuration not found.');
    }
  }

  const existing = await repo.listSubjectConfigs(schoolId, examId);
  const existingKeys = new Set(
    existing.map((row) => `${row.config.examClassConfigurationId}:${row.config.subjectId}`),
  );
  const enabled = new Set(enabledRows.map((row) => row.evaluationType));
  const selected = new Set<string>();
  const candidatesByClass = new Map<
    string,
    Awaited<ReturnType<typeof repo.listSubjectCandidates>>
  >();
  const validatedSchemes = new Set<string>();
  const validatedTeachers = new Set<string>();

  const prepared: Array<{
    item: CreateSubjectConfigInput & { classConfigId: string };
    candidate: Awaited<ReturnType<typeof repo.listSubjectCandidates>>[number];
  }> = [];

  for (const item of input.configs) {
    const classConfig = classConfigById.get(item.classConfigId)!;
    const key = `${item.classConfigId}:${item.subjectId}`;
    if (selected.has(key)) {
      throw duplicate('A subject was selected twice for the same class.');
    }
    selected.add(key);
    if (existingKeys.has(key)) {
      throw duplicate('One of the selected subjects is already configured for this class.');
    }

    assertSubjectEvaluations(enabled, item.evaluations, {
      startDate: classConfig.academicYearStartDate,
      endDate: classConfig.academicYearEndDate,
    });

    let candidates = candidatesByClass.get(classConfig.classId);
    if (!candidates) {
      candidates = await repo.listSubjectCandidates(
        schoolId,
        classConfig.academicYearId,
        classConfig.classId,
      );
      candidatesByClass.set(classConfig.classId, candidates);
    }
    const candidate = candidates.find((subject) => subject.subjectId === item.subjectId);
    if (!candidate) {
      throw validationError('Select a subject offered by this class in the academic year.');
    }

    if (!validatedSchemes.has(item.gradingSchemeId)) {
      await validateGradingScheme(schoolId, item.gradingSchemeId);
      validatedSchemes.add(item.gradingSchemeId);
    }
    if (item.assignedTeacherId) {
      if (!validatedTeachers.has(item.assignedTeacherId)) {
        const teacher = await repo.findTeacher(schoolId, item.assignedTeacherId);
        if (!teacher) throw notFound('Teacher not found.');
        if (teacher.role !== 'TEACHER' || teacher.status !== 'ACTIVE') {
          throw validationError('Select an active teacher.');
        }
        validatedTeachers.add(item.assignedTeacherId);
      }
      const assigned = await repo.hasActiveSubjectAssignment(
        schoolId,
        classConfig.academicYearId,
        item.assignedTeacherId,
        classConfig.classId,
        item.subjectId,
      );
      if (!assigned) {
        throw validationError(
          'The teacher must hold an active subject assignment for this class and subject before exam authorization.',
        );
      }
    }

    prepared.push({ item, candidate });
  }

  try {
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(examSubjectConfigurations)
        .values(
          prepared.map(({ item, candidate }) => ({
            schoolId,
            examClassConfigurationId: item.classConfigId,
            subjectId: item.subjectId,
            gradingSchemeId: item.gradingSchemeId,
            isOptional: item.isOptional ?? candidate.isOptional,
            countInAggregate: candidate.countInAggregate,
            assignedTeacherId: item.assignedTeacherId ?? null,
            displayOrder: item.displayOrder ?? candidate.displayOrder,
            status: item.status ?? 'DRAFT',
            createdBy: auth.user.id,
          })),
        )
        .returning();
      const configByKey = new Map(
        inserted.map((row) => [`${row.examClassConfigurationId}:${row.subjectId}`, row]),
      );
      const components = await tx
        .insert(assessmentComponents)
        .values(
          prepared.flatMap(({ item }) => {
            const config = configByKey.get(`${item.classConfigId}:${item.subjectId}`);
            if (!config) throw new Error('Failed to create subject configuration');
            return item.evaluations.map((evaluation, index) => ({
              schoolId,
              examSubjectConfigurationId: config.id,
              name: evaluationLabel(evaluation.type),
              componentType: evaluation.type,
              maxMarks: formatMoney(evaluation.fullMarks),
              examDate: evaluation.examDate || null,
              startTime: evaluation.startTime || null,
              endTime: evaluation.endTime || null,
              marksEntryDeadline: parseDeadline(evaluation.marksEntryDeadline),
              displayOrder: index,
            }));
          }),
        )
        .returning();

      const activeConfigIds = inserted
        .filter((row) => row.status === 'ACTIVE')
        .map((row) => row.id);
      if (activeConfigIds.length > 0) {
        const sheets = await tx
          .insert(marksSheets)
          .values(
            activeConfigIds.map((configId) => ({
              schoolId,
              examSubjectConfigurationId: configId,
            })),
          )
          .returning();
        const sheetByConfig = new Map(
          sheets.map((sheet) => [sheet.examSubjectConfigurationId, sheet.id]),
        );
        const componentsByConfig = new Map<string, string[]>();
        for (const component of components) {
          const list = componentsByConfig.get(component.examSubjectConfigurationId) ?? [];
          list.push(component.id);
          componentsByConfig.set(component.examSubjectConfigurationId, list);
        }
        await markLifecycle.ensureEvaluationLifecyclesBatch(
          tx,
          schoolId,
          activeConfigIds.map((configId) => ({
            marksheetId: sheetByConfig.get(configId)!,
            componentIds: componentsByConfig.get(configId) ?? [],
          })),
        );
      }
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate(
        'One of the selected subjects is already configured for this class in the examination.',
      );
    }
    throw error;
  }

  return getExamination(auth, examId);
}

export async function updateSubjectConfiguration(
  auth: AuthContext,
  configId: string,
  input: UpdateSubjectConfigInput,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireSubjectConfig(schoolId, configId);
  if (row.examStatus === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  const hasMarks = await repo.hasEnteredMarksForConfig(schoolId, configId);
  if (hasMarks) {
    throw invalidState('Subject configuration cannot change after marks have been entered.');
  }

  const existingComponents = await repo.listMarksheetComponents(schoolId, configId);
  let evaluationsToWrite: SubjectEvaluationInput[] | null = null;
  if (input.evaluations) {
    await validateSubjectEvaluations(
      schoolId,
      row.examId,
      input.evaluations,
      { startDate: row.academicYearStartDate, endDate: row.academicYearEndDate },
    );
    evaluationsToWrite = input.evaluations;
  }
  const beforeFullMarks = sumMoney(existingComponents.map((component) => moneyValue(component.maxMarks)));
  const afterFullMarks = evaluationsToWrite
    ? sumMoney(evaluationsToWrite.map((evaluation) => evaluation.fullMarks))
    : beforeFullMarks;

  if (input.gradingSchemeId) {
    await validateGradingScheme(schoolId, input.gradingSchemeId);
  }
  if (input.assignedTeacherId) {
    await validateTeacherForSubject(
      schoolId,
      row.academicYearId,
      input.assignedTeacherId,
      row.classId,
      row.config.subjectId,
    );
  }

  const nextStatus = input.status ?? row.config.status;
  await db.transaction(async (tx) => {
    if (evaluationsToWrite) {
      const oldComponentIds = existingComponents.map((component) => component.id);
      if (oldComponentIds.length > 0) {
        await tx
          .delete(studentMarkComponentDrafts)
          .where(
            and(
              eq(studentMarkComponentDrafts.schoolId, schoolId),
              inArray(studentMarkComponentDrafts.assessmentComponentId, oldComponentIds),
            ),
          );
        await tx
          .delete(studentMarkComponents)
          .where(
            and(
              eq(studentMarkComponents.schoolId, schoolId),
              inArray(studentMarkComponents.assessmentComponentId, oldComponentIds),
            ),
          );
      }
      await tx
        .delete(assessmentComponents)
        .where(
          and(
            eq(assessmentComponents.schoolId, schoolId),
            eq(assessmentComponents.examSubjectConfigurationId, configId),
          ),
        );
      await tx.insert(assessmentComponents).values(
        evaluationsToWrite.map((evaluation, index) => ({
          schoolId,
          examSubjectConfigurationId: configId,
          name: evaluationLabel(evaluation.type),
          componentType: evaluation.type,
          maxMarks: formatMoney(evaluation.fullMarks),
          examDate: evaluation.examDate || null,
          startTime: evaluation.startTime || null,
          endTime: evaluation.endTime || null,
          marksEntryDeadline:
            evaluation.marksEntryDeadline === undefined
              ? existingComponents.find((component) => component.componentType === evaluation.type)
                  ?.marksEntryDeadline ?? null
              : parseDeadline(evaluation.marksEntryDeadline),
          displayOrder: index,
        })),
      );
    }

    const [updated] = await tx
      .update(examSubjectConfigurations)
      .set({
        ...(input.gradingSchemeId !== undefined ? { gradingSchemeId: input.gradingSchemeId } : {}),
        ...(input.isOptional !== undefined ? { isOptional: input.isOptional } : {}),
        ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
        ...(input.assignedTeacherId !== undefined ? { assignedTeacherId: input.assignedTeacherId } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      })
      .where(and(eq(examSubjectConfigurations.schoolId, schoolId), eq(examSubjectConfigurations.id, configId)))
      .returning();
    if (!updated) throw notFound('Exam subject configuration not found.');

    if (nextStatus === 'ACTIVE') {
      await ensureMarksheet(tx, schoolId, configId);
    } else if (nextStatus === 'ARCHIVED') {
      const sheets = await tx
        .select({ id: marksSheets.id })
        .from(marksSheets)
        .where(
          and(
            eq(marksSheets.schoolId, schoolId),
            eq(marksSheets.examSubjectConfigurationId, configId),
          ),
        );
      await deleteMarksForSheetIds(
        tx,
        schoolId,
        sheets.map((sheet) => sheet.id),
      );
    }


  });

  return getExamination(auth, row.examId);
}

/** Set marks entry deadlines without touching the exam schedule or entered marks. */
export async function updateEvaluationDeadlines(
  auth: AuthContext,
  configId: string,
  input: UpdateEvaluationDeadlinesInput,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireSubjectConfig(schoolId, configId);
  if (row.examStatus === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }

  const deadlines = new Map(input.evaluations.map((item) => [item.type, item.marksEntryDeadline]));
  await db.transaction(async (tx) => {
    const components = await tx
      .select({ id: assessmentComponents.id, type: assessmentComponents.componentType })
      .from(assessmentComponents)
      .where(
        and(
          eq(assessmentComponents.schoolId, schoolId),
          eq(assessmentComponents.examSubjectConfigurationId, configId),
        ),
      );
    const updates = components
      .filter((component) => deadlines.has(component.type as 'WRITTEN' | 'ORAL'))
      .map((component) => ({
        id: component.id,
        deadline: parseDeadline(deadlines.get(component.type as 'WRITTEN' | 'ORAL')),
      }));
    if (updates.length > 0) {
      const values = sql.join(
        updates.map(
          (update) =>
            sql`(${update.id}::uuid, ${update.deadline?.toISOString() ?? null}::timestamptz)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE assessment_components AS c
        SET marks_entry_deadline = v.marks_entry_deadline
        FROM (VALUES ${values}) AS v(id, marks_entry_deadline)
        WHERE c.school_id = ${schoolId} AND c.id = v.id
      `);
    }
  });

  return getExamination(auth, row.examId);
}

export async function deleteSubjectConfiguration(
  auth: AuthContext,
  configId: string,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireSubjectConfig(schoolId, configId);
  if (row.examStatus === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  const hasMarks = await repo.hasEnteredMarksForConfig(schoolId, configId);
  if (hasMarks) {
    throw invalidState('A subject with entered marks cannot be removed.');
  }

  await db.transaction(async (tx) => {
    await deleteSubjectConfigTree(tx, schoolId, configId);

  });
  return getExamination(auth, row.examId);
}

/** Removes many subject configurations from an examination in one transaction. */
export async function deleteSubjectConfigurationsBatch(
  auth: AuthContext,
  examId: string,
  ids: string[],
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const uniqueIds = [...new Set(ids)];
  const exam = await requireExam(schoolId, examId);
  if (exam.exam.status === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  const configs = await repo.listSubjectConfigs(schoolId, examId);
  const known = new Set(configs.map((row) => row.config.id));
  for (const configId of uniqueIds) {
    if (!known.has(configId)) throw notFound('Exam subject configuration not found.');
  }
  if (await repo.hasEnteredMarksForConfigs(schoolId, uniqueIds)) {
    throw invalidState('A subject with entered marks cannot be removed.');
  }
  await db.transaction(async (tx) => deleteSubjectConfigTrees(tx, schoolId, uniqueIds));
  return getExamination(auth, examId);
}

export async function addExamTeacher(
  auth: AuthContext,
  configId: string,
  teacherId: string,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireSubjectConfig(schoolId, configId);
  if (row.examStatus === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  if (row.config.assignedTeacherId === teacherId) {
    throw duplicate('That teacher is already the primary teacher for this subject.');
  }
  await validateTeacherForSubject(
    schoolId,
    row.academicYearId,
    teacherId,
    row.classId,
    row.config.subjectId,
  );

  try {
    await db.transaction(async (tx) => {
      await tx.insert(examTeacherAssignments).values({
        schoolId,
        examSubjectConfigurationId: configId,
        teacherId,
        createdBy: auth.user.id,
      });

    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw duplicate('That teacher is already authorized for this subject.');
    }
    throw error;
  }
  return getExamination(auth, row.examId);
}

export async function removeExamTeacher(
  auth: AuthContext,
  configId: string,
  teacherId: string,
  meta: RequestMeta,
) {
  const schoolId = auth.user.schoolId;
  const row = await requireSubjectConfig(schoolId, configId);
  if (row.examStatus === 'LOCKED') {
    throw invalidState('Locked examinations cannot be changed.');
  }
  if (row.config.assignedTeacherId === teacherId) {
    throw invalidState('Change the primary teacher through the subject configuration first.');
  }
  const deleted = await db
    .delete(examTeacherAssignments)
    .where(
      and(
        eq(examTeacherAssignments.schoolId, schoolId),
        eq(examTeacherAssignments.examSubjectConfigurationId, configId),
        eq(examTeacherAssignments.teacherId, teacherId),
      ),
    )
    .returning({ id: examTeacherAssignments.id });
  if (deleted.length === 0) throw notFound('Exam teacher authorization not found.');


  return getExamination(auth, row.examId);
}

export async function getExamProgress(auth: AuthContext, id: string) {
  const detail = await getExamination(auth, id);
  return detail.progress;
}

export async function previewExamResults(
  auth: AuthContext,
  examId: string,
  classId: string | undefined,
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
  if (!classId) throw validationError('Select a class to preview.');
  const schoolId = auth.user.schoolId;
  const exam = await requireExam(schoolId, examId);

  const classConfig = (await repo.listClassConfigs(schoolId, examId)).find(
    (item) => item.classId === classId,
  );
  if (!classConfig) throw notFound('The selected class is not part of this examination.');

  const subjectRows = (await repo.listSubjectConfigs(schoolId, examId)).filter(
    (subject) => subject.classId === classId && subject.config.status === 'ACTIVE',
  );
  if (subjectRows.length === 0) {
    throw new AppError('RESULT_CONFIGURATION_INVALID', 409, 'No active subjects are configured for this class.');
  }

  const sheets = await repo.listMarksheetsForExam(schoolId, examId);
  const configIds = subjectRows.map((subject) => subject.config.id);
  const components = await repo.listComponents(schoolId, configIds);

  const studentMap = new Map<string, Awaited<ReturnType<typeof repo.listEligibleStudents>>[number]>();
  const eligibility = new Map<string, Set<string>>();
  await Promise.all(
    subjectRows.map(async (subject) => {
      const rows = await repo.listEligibleStudents(
        schoolId,
        exam.exam.academicYearId,
        classId,
        subject.config.subjectId,
        subject.config.isOptional,
      );
      const ids = new Set<string>();
      for (const student of rows) {
        studentMap.set(student.studentId, student);
        ids.add(student.studentId);
      }
      eligibility.set(subject.config.id, ids);
    }),
  );

  const markByStudentAndConfig = new Map<string, Awaited<ReturnType<typeof repo.listMarksheetRows>>[number]>();
  await Promise.all(
    subjectRows.map(async (subject) => {
      const sheet = sheets.find(
        (item) => item.marksheet.examSubjectConfigurationId === subject.config.id,
      );
      if (!sheet) return;
      const rows = await repo.listMarksheetRows(schoolId, sheet.marksheet.id);
      for (const row of rows) {
        markByStudentAndConfig.set(`${row.studentId}:${subject.config.id}`, row);
      }
    }),
  );

  const schemeIds = [...new Set(subjectRows.map((subject) => subject.config.gradingSchemeId))];
  const schemeRows = await Promise.all(
    schemeIds.map((schemeId) => repo.findGradingScheme(schoolId, schemeId)),
  );
  const schemes = new Map(schemeIds.map((schemeId, index) => [schemeId, schemeRows[index]]));
  const bandsFor = (schemeId: string): GradingBandInput[] => {
    const scheme = schemes.get(schemeId);
    if (!scheme || !scheme.bands) return [];
    return scheme.bands.map((band) => ({
      grade: band.grade,
      minPercentage: moneyValue(band.minPercentage),
      maxPercentage: moneyValue(band.maxPercentage),
      gradePoint: numberValue(band.gradePoint),
      isPass: band.isPass,
      sortOrder: band.sortOrder,
    }));
  };
  const gradingBandsBySubject: Record<string, GradingBandInput[]> = {};
  for (const subject of subjectRows) {
    gradingBandsBySubject[subject.config.subjectId] = bandsFor(subject.config.gradingSchemeId);
  }
  const overallBands = bandsFor(subjectRows[0]!.config.gradingSchemeId);

  const rows = [...studentMap.values()]
    .sort((a, b) => (a.rollNumber ?? '').localeCompare(b.rollNumber ?? ''))
    .map((student) => {
      const subjects: CalculationSubjectInput[] = [];
      const missingSubjectIds: string[] = [];
      for (const subject of subjectRows) {
        if (!eligibility.get(subject.config.id)?.has(student.studentId)) continue;
        const mark = markByStudentAndConfig.get(`${student.studentId}:${subject.config.id}`);
        const componentInputs = components
          .filter((component) => component.examSubjectConfigurationId === subject.config.id)
          .map((component) => {
            const value = mark?.components.find(
              (item) => item.assessmentComponentId === component.id,
            );
            return {
              id: component.id,
              name: component.name,
              type: component.componentType,
              maxMarks: moneyValue(component.maxMarks),
              obtained: numberValue(value?.obtainedMarks),
            };
          });
        const status = (mark?.mark.status ?? 'NOT_ENTERED') as
          | 'PRESENT'
          | 'ABSENT'
          | 'EXEMPTED'
          | 'NOT_ENTERED';
        if (status === 'NOT_ENTERED') missingSubjectIds.push(subject.config.subjectId);
        subjects.push({
          subjectId: subject.config.subjectId,
          name: subject.subjectName,
          isOptional: subject.config.isOptional,
          displayOrder: subject.config.displayOrder,
          components: componentInputs,
          status,
        });
      }

      if (missingSubjectIds.length > 0) {
        return {
          studentId: student.studentId,
          studentName: student.fullName,
          rollNumber: student.rollNumber,
          status: 'INCOMPLETE' as const,
          missingSubjectIds,
          result: null,
        };
      }

      try {
        const result = calculateExamResult({
          subjects,
          gradingBands: overallBands,
          gradingBandsBySubject,
          policy: EXAM_RESULT_RULES,
          decimals: EXAM_RESULT_RULES.rounding.decimals,
        });
        return {
          studentId: student.studentId,
          studentName: student.fullName,
          rollNumber: student.rollNumber,
          status: 'COMPLETE' as const,
          missingSubjectIds,
          result,
        };
      } catch (error) {
        if (error instanceof CalculationError && error.code === 'INCOMPLETE') {
          return {
            studentId: student.studentId,
            studentName: student.fullName,
            rollNumber: student.rollNumber,
            status: 'INCOMPLETE' as const,
            missingSubjectIds,
            result: null,
          };
        }
        if (error instanceof CalculationError) {
          throw new AppError('RESULT_CONFIGURATION_INVALID', 409, error.message);
        }
        throw error;
      }
    });

  return {
    examId,
    classId,
    className: classConfig.className,
    policyVersion: EXAM_RESULT_RULES.version,
    rows,
    summary: {
      students: rows.length,
      complete: rows.filter((row) => row.status === 'COMPLETE').length,
      incomplete: rows.filter((row) => row.status === 'INCOMPLETE').length,
    },
  };
}
