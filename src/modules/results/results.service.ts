import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  classes,
  examClassConfigurations,
  examSubjectConfigurations,
  examinations,
  marksheetEvaluationStatuses,
  marksSheets,
  publishedResultSnapshots,
  resultDownloadTokens,
  resultPublications,
  resultSnapshotClassSummaries,
  resultSnapshotSubjectStatistics,
  resultSnapshotSources,
  resultSnapshotVersions,
  schoolSettings,
  type PublicDisclosure,
  type ResultPublication,
  type ResultSnapshotVersion,
} from '../../db/schema/index.js';
import { generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from '../../shared/crypto.js';
import {
  PUBLIC_RESULTS_CACHE_TTL_SECONDS,
  invalidatePublicResultsCache,
  publicDirectoryCacheKey,
  publicOptionsCacheKey,
} from '../../shared/public-results-cache.js';
import { cachedJson } from '../../shared/redis.js';
import {
  AppError,
  emailNotVerified,
  forbidden,
  notFound,
  validationError,
  type ErrorCode,
} from '../../shared/errors.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthContext, UserRole } from '../auth/auth.types.js';
import {
  CalculationError,
  calculateExamResult,
  roundScaled,
  type ComponentEvaluationType,
  type CalculationSubjectEvaluation,
  type CalculationSubjectInput,
  type CalculationResultOutput,
  type GradingBandInput,
} from '../results/result.calculator.js';
import { EXAM_RESULT_RULES } from '../results/result.policy.js';
import { assignPercentageRanks } from './ranking.js';
import { buildResultPdf } from './results.pdf.js';
import * as repo from './results.repository.js';
import { isApprovedEvaluationStatus } from '../marks/marks.evaluation.service.js';

const numberValue = (value: string | number | null | undefined): number =>
  value === null || value === undefined ? 0 : typeof value === 'number' ? value : Number(value);

const nullableNumber = (value: string | number | null | undefined): number | null =>
  value === null || value === undefined ? null : typeof value === 'number' ? value : Number(value);

const dateIso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
};

/** Subject full marks come from the evaluation rows, never from the config. */
function componentFullMarks(components: Array<{ maxMarks: number }>): number {
  const hundredths = components.reduce(
    (total, component) => total + Math.round(component.maxMarks * 100),
    0,
  );
  return roundScaled(hundredths / 100, 'HALF_UP', 2);
}

function requireAdminVerified(auth: AuthContext): void {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
  if (!auth.user.emailVerifiedAt) throw emailNotVerified();
}

export class PublicationBlockedError extends Error {
  readonly statusCode = 409;
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly payload: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PublicationBlockedError';
  }
}

export function isPublicationBlocked(error: unknown): error is PublicationBlockedError {
  return error instanceof PublicationBlockedError;
}

interface PublicationScope {
  publicationType: 'EXAM_CLASS' | 'OVERALL_CLASS';
  academicYearId: string;
  classId?: string | null;
  examinationId?: string | null;
}

interface ExamClassScope {
  publicationType: 'EXAM_CLASS';
  academicYearId: string;
  examinationId: string;
  classId: string;
}

interface ReadinessQuery extends PublicationScope {
  page: number;
  pageSize: number;
  incompleteClassId?: string;
}

interface ConfigIssue {
  code: string;
  message: string;
  resourceType: string;
  resourceId: string | null;
}

interface MissingEvaluationDetail {
  type: string;
  label: string;
  fullMarks: number;
  obtained: number | null;
  status: 'MISSING' | 'PARTIAL' | 'ENTERED';
  components: Array<{ name: string; fullMarks: number; obtained: number | null }>;
}

interface MissingSubjectDetail {
  subjectId: string;
  subjectName: string;
  marksheetId: string | null;
  marksheetStatus: string | null;
  className: string;
  fullMarks: number;
  reason: 'MARKS_NOT_ENTERED' | 'COMPONENT_MARKS_MISSING';
  evaluations: MissingEvaluationDetail[];
}

interface IncompleteStudent {
  studentId: string;
  rollNumber: string;
  studentName: string;
  classId: string;
  className: string;
  missingSubjects: MissingSubjectDetail[];
}

interface CalculatedStudent {
  classId: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  result: CalculationResultOutput;
  rank: number | null;
  rankTied: boolean;
}

interface SubjectMeta {
  configId: string;
  subjectId: string;
  subjectName: string;
  isOptional: boolean;
  countInAggregate: boolean;
  displayOrder: number;
  /** Derived from components; not stored on the subject configuration. */
  fullMarks: number;
  gradingSchemeId: string;
  gradingSchemeName: string;
  components: Array<{
    id: string;
    name: string;
    type: ComponentEvaluationType;
    maxMarks: number;
  }>;
  marksheetId: string | null;
  marksheetIds: string[];
}

interface ExamData {
  exam: NonNullable<Awaited<ReturnType<typeof repo.findExamScope>>>;
  subjects: SubjectMeta[];
  sheets: Awaited<ReturnType<typeof repo.listMarksheetsForClass>>;
  students: Map<
    string,
    Awaited<ReturnType<typeof repo.listEligibleStudents>>[number]
  >;
  eligibility: Map<string, Set<string>>;
  marks: Map<string, Awaited<ReturnType<typeof repo.listMarksheetRows>>[number]>;
  gradingBandsBySubject: Record<string, GradingBandInput[]>;
  overallBands: GradingBandInput[];
  gradingSnapshot: Record<string, unknown>;
  expectedEntries: number;
  completedEntries: number;
  missingEntries: number;
  incompleteStudents: IncompleteStudent[];
  marksheetIssues: Array<{
    marksheetId: string;
    classId: string;
    className: string;
    subjectName: string;
    teacherName: string | null;
    status: 'DRAFT' | 'SUBMITTED' | 'REJECTED';
    url: string;
  }>;
  pendingMarksheets: number;
  rejectedMarksheets: number;
  unverifiedMarksheets: number;
  configIssues: ConfigIssue[];
  calculated: CalculatedStudent[];
  sourceRevision: string;
  expectedStudentIds: string[];
}

/** Result data for every class configured on one examination. */
interface ExamResultData {
  exam: {
    examId: string;
    examName: string;
    academicYearId: string;
    academicYearName: string;
  };
  classes: Array<{ classId: string; className: string; data: ExamData }>;
  expectedEntries: number;
  completedEntries: number;
  missingEntries: number;
  incompleteStudents: IncompleteStudent[];
  marksheetIssues: ExamData['marksheetIssues'];
  pendingMarksheets: number;
  rejectedMarksheets: number;
  unverifiedMarksheets: number;
  configIssues: ConfigIssue[];
  totalStudents: number;
  sourceRevision: string;
}

function bandsForSubject(
  bands: Awaited<ReturnType<typeof repo.listSchemes>>['bands'],
  schemeId: string,
): GradingBandInput[] {
  return bands
    .filter((band) => band.gradingSchemeId === schemeId)
    .map((band) => ({
      grade: band.grade,
      minPercentage: numberValue(band.minPercentage),
      maxPercentage: numberValue(band.maxPercentage),
      gradePoint: nullableNumber(band.gradePoint),
      isPass: band.isPass,
      sortOrder: band.sortOrder,
    }));
}

/**
 * Orders exam subjects the way they are shown on result sheets: compulsory
 * subjects first, optional subjects last, then by creation order (the order the
 * subject was configured for the exam). Subjects created in the same batch share
 * a timestamp, so the earliest scheduled exam date breaks that tie. Name order is
 * only a final tiebreaker so the output stays deterministic.
 */
function orderSubjectRows<
  T extends {
    config: { id: string; isOptional: boolean; createdAt: Date; displayOrder: number };
    subjectName: string;
  },
>(
  rows: T[],
  components: Array<{ examSubjectConfigurationId: string; examDate: string | null }>,
): T[] {
  const earliestExamDate = new Map<string, string>();
  for (const component of components) {
    if (!component.examDate) continue;
    const current = earliestExamDate.get(component.examSubjectConfigurationId);
    if (!current || component.examDate < current) {
      earliestExamDate.set(component.examSubjectConfigurationId, component.examDate);
    }
  }

  return [...rows].sort((a, b) => {
    if (a.config.isOptional !== b.config.isOptional) return a.config.isOptional ? 1 : -1;

    const created = a.config.createdAt.getTime() - b.config.createdAt.getTime();
    if (created !== 0) return created;

    const aDate = earliestExamDate.get(a.config.id);
    const bDate = earliestExamDate.get(b.config.id);
    if (aDate && bDate) {
      if (aDate !== bDate) return aDate < bDate ? -1 : 1;
    } else if (aDate) {
      return -1;
    } else if (bDate) {
      return 1;
    }

    if (a.config.displayOrder !== b.config.displayOrder) {
      return a.config.displayOrder - b.config.displayOrder;
    }
    return a.subjectName.localeCompare(b.subjectName, undefined, { numeric: true });
  });
}

function validateBands(bands: GradingBandInput[]): string | null {
  if (bands.length === 0) return 'The grading scheme has no bands.';
  const sorted = [...bands].sort((a, b) => a.minPercentage - b.minPercentage || a.sortOrder - b.sortOrder);
  if (sorted[0]!.minPercentage !== 0) return 'The first grading band must start at 0%.';
  if (sorted[sorted.length - 1]!.maxPercentage !== 100) {
    return 'The last grading band must end at 100%.';
  }
  for (let index = 0; index < sorted.length; index += 1) {
    const band = sorted[index]!;
    if (band.minPercentage >= band.maxPercentage) {
      return `The band ${band.grade} has an invalid range.`;
    }
    if (index > 0 && band.minPercentage !== sorted[index - 1]!.maxPercentage) {
      return 'Grading bands must be contiguous with no gaps or overlaps.';
    }
  }
  return null;
}

async function loadExamData(
  executor: DbExecutor,
  schoolId: string,
  scope: ExamClassScope,
): Promise<ExamData> {
  const exam = await repo.findExamScope(
    schoolId,
    scope.examinationId,
    scope.academicYearId,
    scope.classId,
    executor,
  );
  if (!exam) throw notFound('The examination, academic year or class scope was not found.');

  const configIssues: ConfigIssue[] = [];
  const subjectRows = await repo.listActiveSubjectRows(
    schoolId,
    scope.examinationId,
    scope.classId,
    executor,
  );
  if (subjectRows.length === 0) {
    configIssues.push({
      code: 'NO_ACTIVE_SUBJECTS',
      message: 'No active subjects are configured for this class.',
      resourceType: 'exam_class_configuration',
      resourceId: exam.classConfigId,
    });
  }

  const configIds = subjectRows.map((row) => row.config.id);
  const components = await repo.listComponents(schoolId, configIds, executor);
  const orderedSubjectRows = orderSubjectRows(subjectRows, components);
  const schemeIds = [...new Set(orderedSubjectRows.map((row) => row.config.gradingSchemeId))];
  const [{ schemes, bands }, defaultScheme] = await Promise.all([
    repo.listSchemes(schoolId, schemeIds, executor),
    repo.findDefaultGradingScheme(schoolId, executor),
  ]);
  const schemeMap = new Map(schemes.map((scheme) => [scheme.id, scheme]));

  const sheets = await repo.listMarksheetsForClass(
    schoolId,
    scope.examinationId,
    scope.classId,
    executor,
  );
  const sheetsByConfig = new Map<string, typeof sheets>();
  for (const sheet of sheets) { const arr = sheetsByConfig.get(sheet.configId) ?? []; arr.push(sheet); sheetsByConfig.set(sheet.configId, arr); }
  const sheetStatusById = new Map(sheets.map((sheet) => [sheet.id, sheet.status as string]));
  const sheetIds = sheets.map((sheet) => sheet.id);
  const evaluationStatusRows = sheetIds.length > 0
    ? await executor
        .select()
        .from(marksheetEvaluationStatuses)
        .where(
          and(
            eq(marksheetEvaluationStatuses.schoolId, schoolId),
            inArray(marksheetEvaluationStatuses.marksheetId, sheetIds),
          ),
        )
    : [];
  const evaluationStatusesBySheet = new Map<string, string[]>();
  for (const row of evaluationStatusRows) {
    const list = evaluationStatusesBySheet.get(row.marksheetId) ?? [];
    list.push(row.status);
    evaluationStatusesBySheet.set(row.marksheetId, list);
  }

  const subjects: SubjectMeta[] = orderedSubjectRows.map((row) => {
    const scheme = schemeMap.get(row.config.gradingSchemeId);
    const subjectBands = bandsForSubject(bands, row.config.gradingSchemeId);
    const bandError = validateBands(subjectBands);
    if (!scheme) {
      configIssues.push({
        code: 'MISSING_GRADING_SCHEME',
        message: `The grading scheme for ${row.subjectName} no longer exists.`,
        resourceType: 'grading_scheme',
        resourceId: row.config.gradingSchemeId,
      });
    } else if (bandError) {
      configIssues.push({
        code: 'INVALID_GRADING_BANDS',
        message: `${row.subjectName}: ${bandError}`,
        resourceType: 'grading_scheme',
        resourceId: row.config.gradingSchemeId,
      });
    }
    const subjectComponents = components
      .filter((component) => component.examSubjectConfigurationId === row.config.id)
      .map((component) => ({
        id: component.id,
        name: component.name,
        type: component.componentType,
        maxMarks: numberValue(component.maxMarks),
      }));
    if (subjectComponents.length === 0) {
      configIssues.push({
        code: 'MISSING_COMPONENTS',
        message: `${row.subjectName} has no assessment components.`,
        resourceType: 'exam_subject_configuration',
        resourceId: row.config.id,
      });
    }
    const configSheets = sheetsByConfig.get(row.config.id) ?? [];
    if (configSheets.length === 0) {
      configIssues.push({
        code: 'MISSING_MARKSHEET',
        message: `${row.subjectName} has no marksheet. Reopen the subject configuration to initialise it.`,
        resourceType: 'exam_subject_configuration',
        resourceId: row.config.id,
      });
    }
    return {
      configId: row.config.id,
      subjectId: row.config.subjectId,
      subjectName: row.subjectName,
      isOptional: row.config.isOptional,
      countInAggregate: row.config.countInAggregate,
      displayOrder: row.config.displayOrder,
      fullMarks: componentFullMarks(subjectComponents),
      gradingSchemeId: row.config.gradingSchemeId,
      gradingSchemeName: row.schemeName,
      components: subjectComponents,
      marksheetId: (sheetsByConfig.get(row.config.id) ?? [])[0]?.id ?? null,
      marksheetIds: (sheetsByConfig.get(row.config.id) ?? []).map((s) => s.id),
    };
  });

  const studentMap = new Map<
    string,
    Awaited<ReturnType<typeof repo.listEligibleStudents>>[number]
  >();
  const eligibility = new Map<string, Set<string>>();
  // Subjects are independent; fetch their rosters concurrently instead of
  // waiting for each query before starting the next one.
  await Promise.all(
    subjects.map(async (subject) => {
      const rows = await repo.listEligibleStudents(
        schoolId,
        exam.academicYearId,
        exam.classId,
        subject.subjectId,
        subject.isOptional,
        executor,
      );
      const ids = new Set<string>();
      for (const student of rows) {
        studentMap.set(student.studentId, student);
        ids.add(student.studentId);
      }
      eligibility.set(subject.configId, ids);
    }),
  );

  // A subject with no eligible students has nothing to enter or publish, so it
  // must not block result readiness/publication.
  if (configIssues.length > 0) {
    const filtered = configIssues.filter((issue) => {
      const subject = subjects.find((item) => item.configId === issue.resourceId);
      if (!subject) return true;
      return (eligibility.get(subject.configId)?.size ?? 0) > 0;
    });
    configIssues.splice(0, configIssues.length, ...filtered);
  }

  const markMap = new Map<
    string,
    Awaited<ReturnType<typeof repo.listMarksheetRows>>[number]
  >();
  await Promise.all(
    subjects.map(async (subject) => {
      if (subject.marksheetIds.length === 0) return;
      const rowSets = await Promise.all(subject.marksheetIds.map((mid) => repo.listMarksheetRows(schoolId, mid, executor)));
      const byStudent = new Map<string, any>();
      for (const rs of rowSets) { for (const r of rs) { const ex = byStudent.get(r.studentId); if (!ex) { byStudent.set(r.studentId, { ...r, components: [...r.components] }); } else { ex.components.push(...r.components); if (r.mark.status === 'NOT_ENTERED' || ex.mark.status === 'NOT_ENTERED') ex.mark.status = 'NOT_ENTERED'; } } }
      for (const row of byStudent.values()) {
        markMap.set(`${row.studentId}:${subject.configId}`, row);
      }
    }),
  );

  const gradingBandsBySubject: Record<string, GradingBandInput[]> = {};
  for (const subject of subjects) {
    gradingBandsBySubject[subject.subjectId] = bandsForSubject(bands, subject.gradingSchemeId);
  }
  const overallBands = defaultScheme?.bands?.length
    ? bandsForSubject(defaultScheme.bands, defaultScheme.scheme.id)
    : subjects.length > 0
      ? bandsForSubject(bands, subjects[0]!.gradingSchemeId)
      : [];

  const incompleteStudents: IncompleteStudent[] = [];
  const calculated: CalculatedStudent[] = [];
  let expectedEntries = 0;
  let completedEntries = 0;

  for (const subject of subjects) {
    expectedEntries += eligibility.get(subject.configId)?.size ?? 0;
  }

  for (const student of [...studentMap.values()].sort((a, b) =>
    (a.rollNumber ?? '').localeCompare(b.rollNumber ?? '', undefined, { numeric: true }),
  )) {
    const rollNumber = student.rollNumber ?? '';
    const calculationSubjects: CalculationSubjectInput[] = [];
    const missingSubjects: IncompleteStudent['missingSubjects'] = [];
    for (const subject of subjects) {
      if (!eligibility.get(subject.configId)?.has(student.studentId)) continue;
      const mark = markMap.get(`${student.studentId}:${subject.configId}`);
      if (!mark || mark.mark.status === 'NOT_ENTERED') {
        missingSubjects.push(
          missingSubjectDetail(
            subject,
            mark,
            exam.className,
            'MARKS_NOT_ENTERED',
            subject.marksheetId ? (sheetStatusById.get(subject.marksheetId) ?? null) : null,
          ),
        );
        continue;
      }
      completedEntries += 1;
      calculationSubjects.push({
        subjectId: subject.subjectId,
        name: subject.subjectName,
        isOptional: subject.isOptional,
        countInAggregate: subject.countInAggregate,
        displayOrder: subject.displayOrder,
        status: mark.mark.status as any,
        components: subject.components.map((component) => {
          const value = mark.components.find(
            (item) => item.assessmentComponentId === component.id,
          );
          return {
            id: component.id,
            name: component.name,
            type: component.type,
            maxMarks: component.maxMarks,
            obtained: nullableNumber(value?.obtainedMarks),
          };
        }),
      });
    }

    if (missingSubjects.length > 0) {
      incompleteStudents.push({
        studentId: student.studentId,
        rollNumber,
        studentName: student.fullName,
        classId: exam.classId,
        className: exam.className,
        missingSubjects,
      });
      continue;
    }

    if (calculationSubjects.length === 0) {
      incompleteStudents.push({
        studentId: student.studentId,
        rollNumber,
        studentName: student.fullName,
        classId: exam.classId,
        className: exam.className,
        missingSubjects: [],
      });
      continue;
    }

    try {
      const result = calculateExamResult({
        subjects: calculationSubjects,
        gradingBands: overallBands,
        gradingBandsBySubject,
        policy: EXAM_RESULT_RULES,
        decimals: EXAM_RESULT_RULES.rounding.decimals,
      });
      calculated.push({
        classId: exam.classId,
        studentId: student.studentId,
        studentName: student.fullName,
        rollNumber,
        result,
        rank: null,
        rankTied: false,
      });
    } catch (error) {
      if (error instanceof CalculationError && error.code === 'INCOMPLETE') {
        const missingIds = Array.isArray(error.details?.subjectIds)
          ? (error.details.subjectIds as string[])
          : [];
        incompleteStudents.push({
          studentId: student.studentId,
          rollNumber,
          studentName: student.fullName,
          classId: exam.classId,
          className: exam.className,
          missingSubjects: subjects
            .filter(
              (subject) =>
                missingIds.includes(subject.subjectId) &&
                eligibility.get(subject.configId)?.has(student.studentId),
            )
            .map((subject) =>
              missingSubjectDetail(
                subject,
                markMap.get(`${student.studentId}:${subject.configId}`),
                exam.className,
                'COMPONENT_MARKS_MISSING',
                subject.marksheetId ? (sheetStatusById.get(subject.marksheetId) ?? null) : null,
              ),
            ),
        });
      } else if (error instanceof CalculationError) {
        configIssues.push({
          code: 'RESULT_CALCULATION_FAILED',
          message: `${student.fullName}: ${error.message}`,
          resourceType: 'exam_subject_configuration',
          resourceId: null,
        });
      } else {
        throw error;
      }
    }
  }

  incompleteStudents.sort((a, b) =>
    (a.rollNumber ?? '').localeCompare(b.rollNumber ?? '', undefined, { numeric: true }),
  );
  const missingEntries = expectedEntries - completedEntries;

  // Ranks are assigned once, when a snapshot is generated on exam lock.
  // Readiness/live views never rank: only the frozen snapshot is authoritative.
  const blockingStatuses = new Set(['DRAFT', 'SUBMITTED', 'REJECTED']);
  const marksheetIssues: ExamData['marksheetIssues'] = sheets
    .filter((sheet) => {
      // A subject with no eligible students has no marks to collect and must not
      // block result publication/readiness.
      const eligibleCount = eligibility.get(sheet.configId)?.size ?? 0;
      if (eligibleCount === 0) return false;

      const evaluationStates = evaluationStatusesBySheet.get(sheet.id) ?? [];
      const hasUnapprovedEvaluation = evaluationStates.some(
        (status) => !isApprovedEvaluationStatus(status),
      );
      return blockingStatuses.has(sheet.status as string) || hasUnapprovedEvaluation;
    })
    .map((sheet) => {
      const evaluationStates = evaluationStatusesBySheet.get(sheet.id) ?? [];
      const blockingEvaluationStatus = evaluationStates.find(
        (status) => !isApprovedEvaluationStatus(status),
      );
      return {
        marksheetId: sheet.id,
        classId: sheet.classId,
        className: sheet.className,
        subjectName: sheet.subjectName,
        teacherName: sheet.teacherName,
        status: (blockingEvaluationStatus ?? sheet.status) as any,
        url: `/schooladmin/marks/${sheet.id}`,
      };
    });

  const pendingMarksheets = marksheetIssues.filter((issue) => issue.status === 'DRAFT').length;
  const rejectedMarksheets = marksheetIssues.filter((issue) => issue.status === 'REJECTED').length;
  const unverifiedMarksheets = marksheetIssues.filter((issue) => issue.status === 'SUBMITTED').length;

  const gradingSnapshot = {
    overallSchemeId: defaultScheme?.scheme.id ?? subjects[0]?.gradingSchemeId ?? null,
    overallBands,
    bySubject: subjects.map((subject) => ({
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      gradingSchemeId: subject.gradingSchemeId,
      gradingSchemeName: subject.gradingSchemeName,
      bands: gradingBandsBySubject[subject.subjectId] ?? [],
    })),
  };

  const sourceShape = {
    exam: {
      id: exam.examId,
      academicYearId: exam.academicYearId,
      classId: exam.classId,
      startDate: exam.examStartDate,
      endDate: exam.examEndDate,
      resultRulesVersion: EXAM_RESULT_RULES.version,
    },
    subjects: subjects.map((subject) => ({
      configId: subject.configId,
      subjectId: subject.subjectId,
      fullMarks: subject.fullMarks,
      isOptional: subject.isOptional,
      countInAggregate: subject.countInAggregate,
      displayOrder: subject.displayOrder,
      gradingSchemeId: subject.gradingSchemeId,
      components: subject.components,
      marksheetId: subject.marksheetId,
    })),
    students: [...studentMap.values()].map((student) => ({
      studentId: student.studentId,
      fullName: student.fullName,
      rollNumber: student.rollNumber,
    })),
    marks: [...markMap.values()].map((row) => ({
      configId: subjects.find((subject) => marksheetMatches(row, subject))?.configId ?? null,
      studentId: row.studentId,
      status: row.mark.status,
      updatedAt: dateIso(row.mark.updatedAt),
      enteredAt: dateIso(row.mark.enteredAt),
      components: row.components
        .map((component) => ({
          componentId: component.assessmentComponentId,
          obtained: component.obtainedMarks,
        }))
        .sort((a, b) => String(a.componentId).localeCompare(String(b.componentId))),
    })),
    sheets: sheets.map((sheet) => ({
      id: sheet.id,
      configId: sheet.configId,
      status: sheet.status,
      version: sheet.version,
      updatedAt: dateIso(sheet.updatedAt),
    })),
  };

  return {
    exam,
    subjects,
    sheets,
    students: studentMap,
    eligibility,
    marks: markMap,
    gradingBandsBySubject,
    overallBands,
    gradingSnapshot,
    expectedEntries,
    completedEntries,
    missingEntries,
    incompleteStudents,
    marksheetIssues,
    pendingMarksheets,
    rejectedMarksheets,
    unverifiedMarksheets,
    configIssues,
    calculated,
    sourceRevision: sha256Hex(JSON.stringify(sourceShape)),
    expectedStudentIds: [...studentMap.keys()].sort(),
  };
}

/** Load, validate and aggregate every class of the examination. */
async function loadExamResultData(
  executor: DbExecutor,
  schoolId: string,
  input: { academicYearId: string; examinationId: string },
): Promise<ExamResultData> {
  const scopes = await repo.listExamClassScopes(schoolId, input.examinationId, executor);
  if (!scopes) throw notFound('The examination was not found.');
  if (scopes.academicYearId !== input.academicYearId) {
    throw validationError('The examination belongs to a different academic year.');
  }
  if (scopes.classes.length === 0) {
    throw validationError('Add at least one class to the examination before publishing.');
  }

  const classes: ExamResultData['classes'] = [];
  const aggregate: ExamResultData = {
    exam: {
      examId: input.examinationId,
      examName: '',
      academicYearId: scopes.academicYearId,
      academicYearName: '',
    },
    classes,
    expectedEntries: 0,
    completedEntries: 0,
    missingEntries: 0,
    incompleteStudents: [],
    marksheetIssues: [],
    pendingMarksheets: 0,
    rejectedMarksheets: 0,
    unverifiedMarksheets: 0,
    configIssues: [],
    totalStudents: 0,
    sourceRevision: '',
  };

  // Classes are independent; load them concurrently while preserving order.
  const classData = await Promise.all(
    scopes.classes.map((classScope) =>
      loadExamData(executor, schoolId, {
        publicationType: 'EXAM_CLASS',
        academicYearId: scopes.academicYearId,
        examinationId: input.examinationId,
        classId: classScope.classId,
      }),
    ),
  );
  for (const [index, data] of classData.entries()) {
    const classScope = scopes.classes[index]!;
    classes.push({ classId: classScope.classId, className: classScope.className, data });
    aggregate.exam.examName = data.exam.examName;
    aggregate.exam.academicYearName = data.exam.academicYearName;
    aggregate.expectedEntries += data.expectedEntries;
    aggregate.completedEntries += data.completedEntries;
    aggregate.missingEntries += data.missingEntries;
    aggregate.incompleteStudents.push(...data.incompleteStudents);
    aggregate.marksheetIssues.push(...data.marksheetIssues);
    aggregate.pendingMarksheets += data.pendingMarksheets;
    aggregate.rejectedMarksheets += data.rejectedMarksheets;
    aggregate.unverifiedMarksheets += data.unverifiedMarksheets;
    aggregate.configIssues.push(...data.configIssues);
    aggregate.totalStudents += data.students.size;
  }

  aggregate.incompleteStudents.sort((a, b) =>
    (a.rollNumber ?? '').localeCompare(b.rollNumber ?? '', undefined, { numeric: true }),
  );
  aggregate.sourceRevision = sha256Hex(
    JSON.stringify(
      classes.map((entry) => ({ classId: entry.classId, revision: entry.data.sourceRevision })),
    ),
  );
  return aggregate;
}

function marksheetMatches(
  row: Awaited<ReturnType<typeof repo.listMarksheetRows>>[number],
  subject: SubjectMeta,
): boolean {
  return subject.marksheetIds.includes(row.mark.marksSheetId as string);
}

/* ------------------------------------------------------------------ */
/* Live class result sheet (teacher dashboard)                         */
/* ------------------------------------------------------------------ */

export interface ClassResultEvaluation {
  type: string;
  label: string;
  fullMarks: number;
}

export interface ClassResultSubject {
  subjectId: string;
  subjectName: string;
  displayOrder: number;
  fullMarks: number;
  evaluationTypes: ClassResultEvaluation[];
}

export interface ClassResultSubjectMark {
  subjectId: string;
  status: 'ENTERED' | 'MISSING' | 'NOT_APPLICABLE';
  obtained: number | null;
  fullMarks: number;
  percentage: number | null;
  grade: string | null;
  outcome: 'PASS' | 'FAIL' | 'ABSENT' | 'EXEMPT' | 'NOT_ENTERED' | 'NOT_APPLICABLE';
  includedInAggregate: boolean;
  evaluations: Array<{ type: string; fullMarks: number; obtained: number | null }>;
}

export interface ClassResultRow {
  studentId: string;
  rollNumber: string;
  studentName: string;
  subjects: Record<string, ClassResultSubjectMark>;
  totalObtained: number;
  totalFull: number;
  percentage: number;
  grade: string | null;
  resultStatus: 'PASS' | 'FAIL' | 'INCOMPLETE';
  rank: number | null;
  rankTied: boolean;
}

export interface ClassResultSheet {
  scope: {
    examinationId: string;
    examinationName: string;
    academicYearId: string;
    academicYearName: string;
    classId: string;
    className: string;
    examStatus: string;
    generatedAt: string;
    source: 'LIVE_MARKS';
  };
  subjects: ClassResultSubject[];
  rows: ClassResultRow[];
  publicationStatus: 'PUBLISHED' | 'UNPUBLISHED';
  ranksVisible: boolean;
  summary: {
    students: number;
    complete: number;
    incomplete: number;
    subjectCount: number;
  };
}

const EVALUATION_LABELS: Record<string, string> = {
  WRITTEN: 'Written',
  ORAL: 'Oral',
  THEORY: 'Theory',
  PRACTICAL: 'Practical',
  INTERNAL: 'Internal',
  TOTAL: 'Total',
  OTHER: 'Other',
};

const evaluationSortOrder = (type: string): number => {
  const order = ['WRITTEN', 'ORAL', 'THEORY', 'PRACTICAL', 'INTERNAL', 'TOTAL', 'OTHER'];
  const index = order.indexOf(type);
  return index === -1 ? order.length : index;
};

function bandForPercentage(
  bands: GradingBandInput[],
  percentage: number,
): GradingBandInput | null {
  const sorted = [...bands].sort((a, b) => b.minPercentage - a.minPercentage);
  const match = sorted.find(
    (band) =>
      percentage >= band.minPercentage &&
      (percentage < band.maxPercentage || (band.maxPercentage === 100 && percentage <= 100)),
  );
  if (match) return match;
  const lowest = [...bands].sort((a, b) => a.minPercentage - b.minPercentage)[0];
  return lowest && percentage === lowest.minPercentage ? lowest : null;
}

function gradeForPercentage(bands: GradingBandInput[], percentage: number): string | null {
  return bandForPercentage(bands, percentage)?.grade ?? null;
}

function isPassForPercentage(bands: GradingBandInput[], percentage: number): boolean {
  const band = bandForPercentage(bands, percentage);
  return band ? band.isPass : percentage >= EXAM_RESULT_RULES.subjectPass.minPercentage;
}

function evaluationsForSubject(subject: SubjectMeta): ClassResultEvaluation[] {
  const totals = new Map<string, number>();
  for (const component of subject.components) {
    totals.set(
      component.type,
      (totals.get(component.type) ?? 0) + Math.round(component.maxMarks * 100),
    );
  }
  return [...totals.entries()]
    .sort(([a], [b]) => evaluationSortOrder(a) - evaluationSortOrder(b) || a.localeCompare(b))
    .map(([type, hundredths]) => ({
      type,
      label: EVALUATION_LABELS[type] ?? type,
      fullMarks: roundScaled(hundredths / 100, 'HALF_UP', 2),
    }));
}

function partialSubjectMark(
  subject: SubjectMeta,
  eligible: boolean,
  mark: Awaited<ReturnType<typeof repo.listMarksheetRows>>[number] | undefined,
  bands: GradingBandInput[],
): ClassResultSubjectMark {
  const evaluations = evaluationsForSubject(subject).map((evaluation) => {
    const componentIds = subject.components
      .filter((component) => component.type === evaluation.type)
      .map((component) => component.id);
    const values = componentIds.map(
      (componentId) =>
        mark?.components.find((component) => component.assessmentComponentId === componentId)
          ?.obtainedMarks,
    );
    const obtained =
      componentIds.length > 0 && values.every((value) => value !== null && value !== undefined)
        ? roundScaled(
            values.reduce((sum, value) => sum + Math.round(numberValue(value) * 100), 0) / 100,
            'HALF_UP',
            2,
          )
        : null;
    return { type: evaluation.type, fullMarks: evaluation.fullMarks, obtained };
  });

  const base: ClassResultSubjectMark = {
    subjectId: subject.subjectId,
    status: 'NOT_APPLICABLE',
    obtained: null,
    fullMarks: subject.fullMarks,
    percentage: null,
    grade: null,
    outcome: 'NOT_APPLICABLE',
    includedInAggregate: false,
    evaluations,
  };
  if (!eligible || !mark) return base;
  if (mark.mark.status === 'NOT_ENTERED') {
    return { ...base, status: 'MISSING', outcome: 'NOT_ENTERED' };
  }
  if (mark.mark.status === 'ABSENT') {
    return { ...base, status: 'ENTERED', outcome: 'ABSENT' };
  }
  if (mark.mark.status === 'EXEMPTED') {
    return { ...base, status: 'ENTERED', outcome: 'EXEMPT' };
  }

  const obtainedHundredths = subject.components.reduce((sum, component) => {
    const value = mark.components.find(
      (item) => item.assessmentComponentId === component.id,
    )?.obtainedMarks;
    return sum + Math.round(numberValue(value) * 100);
  }, 0);
  const obtained = roundScaled(obtainedHundredths / 100, 'HALF_UP', 2);
  const percentage =
    subject.fullMarks > 0 ? roundScaled((obtained / subject.fullMarks) * 100, 'HALF_UP', 2) : 0;
  return {
    ...base,
    status: 'ENTERED',
    obtained,
    percentage,
    grade: gradeForPercentage(bands, percentage),
    outcome: isPassForPercentage(bands, percentage) ? 'PASS' : 'FAIL',
    includedInAggregate: subject.countInAggregate,
  };
}

/**
 * Explains exactly which evaluations still need marks for an incomplete
 * student. Used by the publication readiness report so the admin can act on
 * evaluation-level gaps instead of only seeing a subject name.
 */
function missingSubjectDetail(
  subject: SubjectMeta,
  mark: Awaited<ReturnType<typeof repo.listMarksheetRows>>[number] | undefined,
  className: string,
  reason: MissingSubjectDetail['reason'],
  marksheetStatus: string | null,
): MissingSubjectDetail {
  const evaluations = evaluationsForSubject(subject).map((evaluation) => {
    const components = subject.components
      .filter((component) => component.type === evaluation.type)
      .map((component) => {
        const raw =
          reason === 'MARKS_NOT_ENTERED'
            ? null
            : mark?.components.find(
                (item) => item.assessmentComponentId === component.id,
              )?.obtainedMarks;
        return {
          name: component.name,
          fullMarks: component.maxMarks,
          obtained: nullableNumber(raw),
        };
      });
    const entered = components.filter((component) => component.obtained !== null).length;
    const obtained =
      components.length > 0 && entered === components.length
        ? roundScaled(
            components.reduce((sum, component) => sum + Math.round((component.obtained ?? 0) * 100), 0) / 100,
            'HALF_UP',
            2,
          )
        : null;
    return {
      type: evaluation.type,
      label: evaluation.label,
      fullMarks: evaluation.fullMarks,
      obtained,
      status:
        entered === 0 ? ('MISSING' as const) : entered === components.length ? ('ENTERED' as const) : ('PARTIAL' as const),
      components,
    };
  });

  return {
    subjectId: subject.subjectId,
    subjectName: subject.subjectName,
    marksheetId: subject.marksheetId,
    marksheetStatus,
    className,
    fullMarks: subject.fullMarks,
    reason,
    evaluations,
  };
}

/**
 * Builds the teacher-facing class result sheet from live marks. Unlike the
 * published snapshot path this includes DRAFT/VERIFIED marks and keeps students
 * with missing entries visible. Ranks are copied from the published snapshot
 * and stay hidden until publication; they are never computed here.
 */
export async function getClassResultSheet(
  auth: AuthContext,
  scope: { examinationId: string; academicYearId: string; classId: string },
): Promise<ClassResultSheet> {
  const schoolId = auth.user.schoolId;
  const exam = await repo.findExamScope(
    schoolId,
    scope.examinationId,
    scope.academicYearId,
    scope.classId,
  );
  if (!exam) throw notFound('The examination, academic year or class scope was not found.');

  const publication = await repo.findPublicationByScope(
    schoolId,
    {
      publicationType: 'EXAM_CLASS',
      academicYearId: scope.academicYearId,
      examinationId: scope.examinationId,
      classId: scope.classId,
    },
    db,
  );
  const ranksVisible = publication?.status === 'PUBLISHED';
  // Ranks are never recalculated from live marks. They exist only on the
  // snapshot created when the examination was locked.
  const snapshotRanks =
    ranksVisible && publication?.currentSnapshotVersionId
      ? new Map(
          (
            await repo.listSnapshotRanks(
              schoolId,
              publication.currentSnapshotVersionId,
              db,
            )
          ).map((row) => [row.studentId, row] as const),
        )
      : new Map<string, { rank: number | null; rankTied: boolean }>();

  const subjectRows = await repo.listActiveSubjectRows(
    schoolId,
    scope.examinationId,
    scope.classId,
  );
  const configIds = subjectRows.map((row) => row.config.id);
  const [components, schemeData, sheets, defaultScheme] = await Promise.all([
    repo.listComponents(schoolId, configIds),
    repo.listSchemes(schoolId, [...new Set(subjectRows.map((row) => row.config.gradingSchemeId))]),
    repo.listMarksheetsForClass(schoolId, scope.examinationId, scope.classId),
    repo.findDefaultGradingScheme(schoolId),
  ]);
  const orderedSubjectRows = orderSubjectRows(subjectRows, components);
  const sheetsByConfig = new Map<string, typeof sheets>();
  for (const sheet of sheets) { const arr = sheetsByConfig.get(sheet.configId) ?? []; arr.push(sheet); sheetsByConfig.set(sheet.configId, arr); }

  const subjects: SubjectMeta[] = orderedSubjectRows.map((row) => {
    const subjectComponents = components
      .filter((component) => component.examSubjectConfigurationId === row.config.id)
      .map((component) => ({
        id: component.id,
        name: component.name,
        type: component.componentType,
        maxMarks: numberValue(component.maxMarks),
      }));
    return {
      configId: row.config.id,
      subjectId: row.config.subjectId,
      subjectName: row.subjectName,
      isOptional: row.config.isOptional,
      countInAggregate: row.config.countInAggregate,
      displayOrder: row.config.displayOrder,
      fullMarks: componentFullMarks(subjectComponents),
      gradingSchemeId: row.config.gradingSchemeId,
      gradingSchemeName: row.schemeName,
      components: subjectComponents,
      marksheetId: (sheetsByConfig.get(row.config.id) ?? [])[0]?.id ?? null,
      marksheetIds: (sheetsByConfig.get(row.config.id) ?? []).map((s) => s.id),
    };
  });

  const gradingBandsBySubject: Record<string, GradingBandInput[]> = {};
  for (const subject of subjects) {
    gradingBandsBySubject[subject.subjectId] = bandsForSubject(
      schemeData.bands,
      subject.gradingSchemeId,
    );
  }
  const overallBands = defaultScheme?.bands?.length
    ? bandsForSubject(defaultScheme.bands, defaultScheme.scheme.id)
    : subjects.length > 0
      ? gradingBandsBySubject[subjects[0]!.subjectId] ?? []
      : [];

  const studentMap = new Map<
    string,
    Awaited<ReturnType<typeof repo.listEligibleStudents>>[number]
  >();
  const eligibility = new Map<string, Set<string>>();
  await Promise.all(
    subjects.map(async (subject) => {
      const rows = await repo.listEligibleStudents(
        schoolId,
        exam.academicYearId,
        exam.classId,
        subject.subjectId,
        subject.isOptional,
      );
      const ids = new Set<string>();
      for (const student of rows) {
        studentMap.set(student.studentId, student);
        ids.add(student.studentId);
      }
      eligibility.set(subject.configId, ids);
    }),
  );

  const markMap = new Map<
    string,
    Awaited<ReturnType<typeof repo.listMarksheetRows>>[number]
  >();
  await Promise.all(
    subjects.map(async (subject) => {
      if (subject.marksheetIds.length === 0) return;
      const rowSets = await Promise.all(subject.marksheetIds.map((mid) => repo.listMarksheetRows(schoolId, mid)));
      const byStudent = new Map<string, any>();
      for (const rs of rowSets) { for (const r of rs) { const ex = byStudent.get(r.studentId); if (!ex) { byStudent.set(r.studentId, { ...r, components: [...r.components] }); } else { ex.components.push(...r.components); if (r.mark.status === 'NOT_ENTERED' || ex.mark.status === 'NOT_ENTERED') ex.mark.status = 'NOT_ENTERED'; } } }
      for (const row of byStudent.values()) {
        markMap.set(`${row.studentId}:${subject.configId}`, row);
      }
    }),
  );

  const rows: ClassResultRow[] = [];
  for (const student of [...studentMap.values()].sort((a, b) =>
    (a.rollNumber ?? '').localeCompare(b.rollNumber ?? '', undefined, { numeric: true }),
  )) {
    const rollNumber = student.rollNumber ?? '';
    const calculationSubjects: CalculationSubjectInput[] = [];
    let missingCount = 0;

    for (const subject of subjects) {
      const eligible = eligibility.get(subject.configId)?.has(student.studentId) ?? false;
      if (!eligible) continue;
      const mark = markMap.get(`${student.studentId}:${subject.configId}`);
      if (!mark || mark.mark.status === 'NOT_ENTERED') {
        missingCount += 1;
        calculationSubjects.push({
          subjectId: subject.subjectId,
          name: subject.subjectName,
          isOptional: subject.isOptional,
          countInAggregate: subject.countInAggregate,
          displayOrder: subject.displayOrder,
          status: 'NOT_ENTERED',
          components: subject.components.map((component) => ({
            id: component.id,
            name: component.name,
            type: component.type,
            maxMarks: component.maxMarks,
            obtained: null,
          })),
        });
        continue;
      }
      calculationSubjects.push({
        subjectId: subject.subjectId,
        name: subject.subjectName,
        isOptional: subject.isOptional,
        countInAggregate: subject.countInAggregate,
        displayOrder: subject.displayOrder,
        status: mark.mark.status as any,
        components: subject.components.map((component) => ({
          id: component.id,
          name: component.name,
          type: component.type,
          maxMarks: component.maxMarks,
          obtained: nullableNumber(
            mark.components.find((item) => item.assessmentComponentId === component.id)
              ?.obtainedMarks,
          ),
        })),
      });
    }

    const subjectMarks: Record<string, ClassResultSubjectMark> = {};
    for (const subject of subjects) {
      subjectMarks[subject.subjectId] = partialSubjectMark(
        subject,
        eligibility.get(subject.configId)?.has(student.studentId) ?? false,
        markMap.get(`${student.studentId}:${subject.configId}`),
        gradingBandsBySubject[subject.subjectId] ?? [],
      );
    }

    let totalHundredths = 0;
    let fullHundredths = 0;
    if (missingCount === 0 && calculationSubjects.length > 0) {
      try {
        const result = calculateExamResult({
          subjects: calculationSubjects,
          gradingBands: overallBands,
          gradingBandsBySubject,
          policy: EXAM_RESULT_RULES,
          decimals: EXAM_RESULT_RULES.rounding.decimals,
        });
        for (const resultSubject of result.subjects) {
          subjectMarks[resultSubject.subjectId] = {
            subjectId: resultSubject.subjectId,
            status: 'ENTERED',
            obtained: resultSubject.obtained,
            fullMarks: resultSubject.fullMarks,
            percentage: resultSubject.percentage,
            grade: resultSubject.grade,
            outcome: resultSubject.outcome,
            includedInAggregate: resultSubject.includedInAggregate,
            evaluations: resultSubject.evaluations.map(
              (evaluation: CalculationSubjectEvaluation) => ({
                type: String(evaluation.type),
                fullMarks: evaluation.fullMarks,
                obtained: evaluation.obtained,
              }),
            ),
          };
        }
        rows.push({
          studentId: student.studentId,
          rollNumber,
          studentName: student.fullName,
          subjects: subjectMarks,
          totalObtained: result.totalObtained,
          totalFull: result.totalFull,
          percentage: result.percentage,
          grade: result.grade,
          resultStatus: result.resultStatus,
          rank: null,
          rankTied: false,
        });
        continue;
      } catch {
        // Fall through to the provisional, display-only aggregation below.
      }
    }

    for (const subject of subjects) {
      const mark = subjectMarks[subject.subjectId];
      if (!mark?.includedInAggregate || mark.obtained === null) continue;
      totalHundredths += Math.round(mark.obtained * 100);
      fullHundredths += Math.round(mark.fullMarks * 100);
    }
    const totalObtained = roundScaled(totalHundredths / 100, 'HALF_UP', 2);
    const totalFull = roundScaled(fullHundredths / 100, 'HALF_UP', 2);
    const percentage =
      fullHundredths > 0 ? roundScaled((totalHundredths / fullHundredths) * 100, 'HALF_UP', 2) : 0;
    const fail = subjects.some((subject) => {
      const mark = subjectMarks[subject.subjectId];
      return (
        Boolean(mark) &&
        mark!.status === 'ENTERED' &&
        (mark!.outcome === 'FAIL' || mark!.outcome === 'ABSENT')
      );
    });
    rows.push({
      studentId: student.studentId,
      rollNumber,
      studentName: student.fullName,
      subjects: subjectMarks,
      totalObtained,
      totalFull,
      percentage,
      grade: gradeForPercentage(overallBands, percentage),
      resultStatus: missingCount > 0 || calculationSubjects.length === 0 ? 'INCOMPLETE' : fail ? 'FAIL' : 'PASS',
      rank: null,
      rankTied: false,
    });
  }

  for (const row of rows) {
    const snapshotRank = snapshotRanks.get(row.studentId);
    row.rank = snapshotRank?.rank ?? null;
    row.rankTied = snapshotRank?.rankTied ?? false;
  }

  return {
    scope: {
      examinationId: exam.examId,
      examinationName: exam.examName,
      academicYearId: exam.academicYearId,
      academicYearName: exam.academicYearName,
      classId: exam.classId,
      className: exam.className,
      examStatus: exam.examStatus,
      generatedAt: new Date().toISOString(),
      source: 'LIVE_MARKS',
    },
    subjects: subjects.map((subject) => ({
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      displayOrder: subject.displayOrder,
      fullMarks: subject.fullMarks,
      evaluationTypes: evaluationsForSubject(subject),
    })),
    rows,
    publicationStatus: publication?.status ?? 'UNPUBLISHED',
    ranksVisible,
    summary: {
      students: rows.length,
      complete: rows.filter((row) => row.resultStatus !== 'INCOMPLETE').length,
      incomplete: rows.filter((row) => row.resultStatus === 'INCOMPLETE').length,
      subjectCount: subjects.length,
    },
  };
}

const DEFAULT_DISCLOSURE: PublicDisclosure = {
  showSubjectMarks: true,
  showComponents: false,
  showGrade: true,
  showRank: true,
  showResultStatus: true,
  showPublicationDate: true,
  showSchoolLogo: true,
  notice: null,
};

function mergeDisclosure(
  base: PublicDisclosure | null | undefined,
  override: Partial<PublicDisclosure> | undefined,
): PublicDisclosure {
  return {
    ...DEFAULT_DISCLOSURE,
    ...(base ?? {}),
    ...(override ?? {}),
  };
}

function publicationSummary(publication: ResultPublication | null) {
  return {
    id: publication?.id ?? null,
    status: publication?.status ?? 'UNPUBLISHED',
    currentVersion: publication?.currentVersion ?? 0,
    staleSource: publication?.staleSource ?? false,
  };
}

function summaryBlock(data: ExamResultData) {
  const incompleteStudents = data.incompleteStudents.length;
  return {
    className: data.classes.map((entry) => entry.className).join(', '),
    totalStudents: data.totalStudents,
    completedStudents: data.totalStudents - incompleteStudents,
    incompleteStudents,
    missingEntries: data.missingEntries,
  };
}

function classBreakdown(data: ExamResultData) {
  return data.classes.map((entry) => ({
    classId: entry.classId,
    className: entry.className,
    totalStudents: entry.data.students.size,
    incompleteStudents: entry.data.incompleteStudents.length,
  }));
}

function configBlocked(issues: ConfigIssue[]) {
  return new PublicationBlockedError(
    'RESULT_CONFIGURATION_INVALID',
    'The result configuration is incomplete.',
    { validationErrors: issues },
  );
}

function incompleteBlocked(
  data: ExamResultData,
  page: number,
  pageSize: number,
  incompleteClassId?: string,
) {
  const scopedStudents = incompleteClassId
    ? data.incompleteStudents.filter((student) => student.classId === incompleteClassId)
    : data.incompleteStudents;
  const skipped = (page - 1) * pageSize;
  return new PublicationBlockedError(
    'RESULT_INCOMPLETE',
    'Result cannot be published. Some student marks are missing.',
    {
      summary: summaryBlock(data),
      classBreakdown: classBreakdown(data),
      incompleteStudents: scopedStudents.slice(skipped, skipped + pageSize),
      pagination: {
        page,
        limit: pageSize,
        total: scopedStudents.length,
        totalPages: Math.max(1, Math.ceil(scopedStudents.length / pageSize)),
      },
    },
  );
}

function pendingBlocked(data: ExamResultData) {
  return new PublicationBlockedError(
    'RESULT_MARKSHEETS_PENDING',
    'Result cannot be published. Some marksheets are not verified.',
    {
      summary: summaryBlock(data),
      marksheetIssues: data.marksheetIssues,
    },
  );
}

function assertPublishable(
  data: ExamResultData,
  page = 1,
  pageSize = 50,
  incompleteClassId?: string,
): void {
  if (data.configIssues.length > 0) {
    throw configBlocked(data.configIssues);
  }
  if (data.incompleteStudents.length > 0 || data.missingEntries > 0) {
    throw incompleteBlocked(data, page, pageSize, incompleteClassId);
  }
  if (data.pendingMarksheets + data.rejectedMarksheets + data.unverifiedMarksheets > 0) {
    throw pendingBlocked(data);
  }
  const calculated = data.classes.reduce((sum, entry) => sum + entry.data.calculated.length, 0);
  if (calculated !== data.totalStudents) {
    throw incompleteBlocked(data, page, pageSize, incompleteClassId);
  }
  if (data.totalStudents === 0) {
    throw new AppError(
      'RESULT_INCOMPLETE',
      409,
      'No eligible students were found for this examination.',
    );
  }
}

function classSummaryValues(data: ExamData) {
  const results = data.calculated;
  const percentages = results.map((row) => row.result.percentage);
  const absentStudents = results.filter((row) =>
    row.result.subjects.every((subject) => subject.outcome === 'ABSENT'),
  ).length;
  const appearedStudents = Math.max(0, results.length - absentStudents);
  const passedStudents = results.filter((row) => row.result.resultStatus === 'PASS').length;
  const failedStudents = results.filter((row) => row.result.resultStatus === 'FAIL').length;
  const gradeDistribution: Record<string, number> = {};
  for (const result of results) {
    const grade = result.result.grade ?? 'UNGRADED';
    gradeDistribution[grade] = (gradeDistribution[grade] ?? 0) + 1;
  }
  const average = percentages.length
    ? percentages.reduce((sum, value) => sum + value, 0) / percentages.length
    : null;
  return {
    totalStudents: data.students.size,
    appearedStudents,
    passedStudents,
    failedStudents,
    absentStudents,
    promotedStudents: 0,
    retainedStudents: 0,
    passPercentage: appearedStudents ? Number(((passedStudents / appearedStudents) * 100).toFixed(2)) : null,
    averagePercentage: average === null ? null : Number(average.toFixed(2)),
    highestPercentage: percentages.length ? Number(Math.max(...percentages).toFixed(2)) : null,
    lowestPercentage: percentages.length ? Number(Math.min(...percentages).toFixed(2)) : null,
    gradeDistribution,
  };
}

function subjectStatisticsValues(data: ExamData) {
  return data.subjects.map((subject) => {
    const outputs = data.calculated
      .map((row) => row.result.subjects.find((item) => item.subjectId === subject.subjectId))
      .filter((item): item is CalculationResultOutput['subjects'][number] => Boolean(item));
    const appeared = outputs.filter((item) => item.outcome === 'PASS' || item.outcome === 'FAIL');
    const passed = outputs.filter((item) => item.outcome === 'PASS').length;
    const failed = outputs.filter((item) => item.outcome === 'FAIL').length;
    const absent = outputs.filter((item) => item.outcome === 'ABSENT').length;
    const exempted = outputs.filter((item) => item.outcome === 'EXEMPT').length;
    const obtained = appeared
      .map((item) => item.obtained)
      .filter((value): value is number => value !== null);
    const averageObtained = obtained.length
      ? obtained.reduce((sum, value) => sum + value, 0) / obtained.length
      : null;
    return {
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      fullMarks: subject.fullMarks,
      appearedCount: appeared.length,
      passedCount: passed,
      failedCount: failed,
      absentCount: absent,
      exemptedCount: exempted,
      averageObtained,
      highestObtained: obtained.length ? Math.max(...obtained) : null,
      lowestObtained: obtained.length ? Math.min(...obtained) : null,
      averagePercentage:
        averageObtained === null || subject.fullMarks === 0
          ? null
          : Number(((averageObtained / subject.fullMarks) * 100).toFixed(2)),
      passPercentage:
        appeared.length === 0 ? null : Number(((passed / appeared.length) * 100).toFixed(2)),
    };
  });
}

interface SnapshotWriteArgs {
  schoolId: string;
  publication: ResultPublication;
  data: ExamResultData;
  actorId: string;
  version: number;
  disclosure: PublicDisclosure;
  now: Date;
}

/**
 * The only place ranks are computed. Ranks are assigned per class while the
 * single exam-wide snapshot is generated; reads only consume the stored rank.
 */
async function writeExamSnapshotVersion(
  tx: DbExecutor,
  args: SnapshotWriteArgs,
): Promise<{
  version: ResultSnapshotVersion;
  snapshotRows: Array<Record<string, unknown>>;
  checksum: string;
}> {
  const { schoolId, publication, data, actorId, version: versionNumber, disclosure, now } = args;
  const first = data.classes[0];
  if (!first) throw new AppError('RESULT_INCOMPLETE', 409, 'The examination has no classes.');

  const classConfigs = data.classes.map((entry) => {
    assignPercentageRanks(entry.data.calculated);
    return {
      id: entry.classId,
      name: entry.className,
      subjects: entry.data.subjects.map((subject) => ({
        configId: subject.configId,
        subjectId: subject.subjectId,
        subjectName: subject.subjectName,
        fullMarks: subject.fullMarks,
        isOptional: subject.isOptional,
        countInAggregate: subject.countInAggregate,
        displayOrder: subject.displayOrder,
        gradingSchemeId: subject.gradingSchemeId,
        components: subject.components,
      })),
      gradingSnapshot: entry.data.gradingSnapshot,
    };
  });

  const [insertedVersion] = await tx
    .insert(resultSnapshotVersions)
    .values({
      schoolId,
      publicationId: publication.id,
      version: versionNumber,
      snapshotDataVersion: 1,
      status: 'STAGING',
      calculationConfig: {
        algorithmVersion: 1,
        publicationType: 'EXAM_CLASS',
        exam: {
          id: data.exam.examId,
          name: data.exam.examName,
          startDate: first.data.exam.examStartDate,
          endDate: first.data.exam.examEndDate,
        },
        academicYear: {
          id: data.exam.academicYearId,
          name: data.exam.academicYearName,
        },
        resultRules: EXAM_RESULT_RULES,
        classes: classConfigs,
        subjects: classConfigs.flatMap((entry) => entry.subjects),
      },
      gradingSnapshot: {
        ...first.data.gradingSnapshot,
        classes: data.classes.map((entry) => ({
          classId: entry.classId,
          ...entry.data.gradingSnapshot,
        })),
      },
      disclosureSnapshot: disclosure,
      sourceSnapshotReferences: [],
      totalStudents: data.totalStudents,
      sourceRevision: data.sourceRevision,
      checksum: null,
      generatedAt: now,
      generatedBy: actorId,
    })
    .returning();
  if (!insertedVersion) throw new Error('Failed to create snapshot version.');

  const snapshotRows = data.classes.flatMap((entry) =>
    entry.data.calculated.map((row) => ({
      schoolId,
      publicationId: publication.id,
      snapshotVersionId: insertedVersion.id,
      studentId: row.studentId,
      classId: entry.classId,
      studentName: row.studentName,
      rollNumber: row.rollNumber,
      subjectResults: row.result.subjects,
      examResults: null,
      totalObtained: numericString(row.result.totalObtained, 2),
      totalFull: numericString(row.result.totalFull, 2),
      percentage: numericString(row.result.percentage, 2),
      percentageUnrounded: numericString(row.result.percentageRaw, 6),
      grade: row.result.grade,
      gradePoint: row.result.gradePoint === null ? null : numericString(row.result.gradePoint, 2),
      resultStatus: row.result.resultStatus,
      rank: row.rank,
      rankTied: row.rankTied,
      includedSubjects: row.result.includedSubjects,
      absentSubjects: row.result.absentSubjects,
      exemptedSubjects: row.result.exemptedSubjects,
      promotionStatus: null,
      remarks: null,
    })),
  );
  if (snapshotRows.length !== data.totalStudents) {
    throw new AppError('RESULT_INCOMPLETE', 409, 'The snapshot row count did not match the expected student count.');
  }
  if (snapshotRows.length > 0) {
    await tx.insert(publishedResultSnapshots).values(snapshotRows);
  }

  await tx.insert(resultSnapshotClassSummaries).values(
    data.classes.map((entry) => {
      const summary = classSummaryValues(entry.data);
      return {
        schoolId,
        snapshotVersionId: insertedVersion.id,
        classId: entry.classId,
        totalStudents: summary.totalStudents,
        appearedStudents: summary.appearedStudents,
        passedStudents: summary.passedStudents,
        failedStudents: summary.failedStudents,
        absentStudents: summary.absentStudents,
        promotedStudents: summary.promotedStudents,
        retainedStudents: summary.retainedStudents,
        passPercentage: summary.passPercentage === null ? null : numericString(summary.passPercentage, 2),
        averagePercentage: summary.averagePercentage === null ? null : numericString(summary.averagePercentage, 2),
        highestPercentage: summary.highestPercentage === null ? null : numericString(summary.highestPercentage, 2),
        lowestPercentage: summary.lowestPercentage === null ? null : numericString(summary.lowestPercentage, 2),
        gradeDistribution: summary.gradeDistribution,
      };
    }),
  );

  const statisticsRows = data.classes.flatMap((entry) =>
    subjectStatisticsValues(entry.data)
      // A subject with no assessment components has no full marks. Readiness
      // ignores it when no student is eligible, but it must not produce a
      // statistics row because the table requires full_marks > 0.
      .filter((stat) => stat.fullMarks > 0)
      .map((stat) => ({
        schoolId,
        snapshotVersionId: insertedVersion.id,
        classId: entry.classId,
        publicationType: 'EXAM_CLASS' as const,
        examinationId: data.exam.examId,
        subjectId: stat.subjectId,
        subjectName: stat.subjectName,
        fullMarks: numericString(stat.fullMarks, 2),
        appearedCount: stat.appearedCount,
        passedCount: stat.passedCount,
        failedCount: stat.failedCount,
        absentCount: stat.absentCount,
        exemptedCount: stat.exemptedCount,
        averageObtained: stat.averageObtained === null ? null : numericString(stat.averageObtained, 2),
        highestObtained: stat.highestObtained === null ? null : numericString(stat.highestObtained, 2),
        lowestObtained: stat.lowestObtained === null ? null : numericString(stat.lowestObtained, 2),
        averagePercentage: stat.averagePercentage === null ? null : numericString(stat.averagePercentage, 2),
        passPercentage: stat.passPercentage === null ? null : numericString(stat.passPercentage, 2),
      })),
  );
  if (statisticsRows.length > 0) {
    await tx.insert(resultSnapshotSubjectStatistics).values(statisticsRows);
  }

  const checksum = sha256Hex(
    JSON.stringify(
      snapshotRows
        .map((row) => ({
          classId: row.classId,
          studentId: row.studentId,
          rollNumber: row.rollNumber,
          totalObtained: row.totalObtained,
          totalFull: row.totalFull,
          percentage: row.percentage,
          grade: row.grade,
          resultStatus: row.resultStatus,
          rank: row.rank,
          subjects: row.subjectResults,
        }))
        .sort(
          (a, b) =>
            String(a.classId).localeCompare(String(b.classId)) ||
            String(a.studentId).localeCompare(String(b.studentId)),
        ),
    ),
  );
  await tx
    .update(resultSnapshotVersions)
    .set({ checksum })
    .where(
      and(
        eq(resultSnapshotVersions.schoolId, schoolId),
        eq(resultSnapshotVersions.id, insertedVersion.id),
      ),
    );

  return { version: { ...insertedVersion, checksum }, snapshotRows, checksum };
}

async function activatePreparedSnapshot(
  tx: DbExecutor,
  args: {
    schoolId: string;
    publication: ResultPublication;
    version: ResultSnapshotVersion;
    sheetIds: string[];
    pinHash: string | null;
    actorId: string;
    actorRole: UserRole;
    reason: string | null;
    meta: RequestMeta;
  },
) {
  const { schoolId, publication, version, sheetIds, pinHash, actorId, actorRole, reason, meta } =
    args;
  const now = new Date();
  let supersededVersionId: string | null = null;
  if (publication.currentSnapshotVersionId && publication.currentSnapshotVersionId !== version.id) {
    const [superseded] = await tx
      .update(resultSnapshotVersions)
      .set({ status: 'SUPERSEDED', supersededAt: now })
      .where(
        and(
          eq(resultSnapshotVersions.schoolId, schoolId),
          eq(resultSnapshotVersions.id, publication.currentSnapshotVersionId),
          eq(resultSnapshotVersions.status, 'ACTIVE'),
        ),
      )
      .returning({ id: resultSnapshotVersions.id });
    supersededVersionId = superseded?.id ?? null;
  }

  const [activated] = await tx
    .update(resultSnapshotVersions)
    .set({ status: 'ACTIVE', checksum: version.checksum, activatedAt: now, activatedBy: actorId })
    .where(
      and(
        eq(resultSnapshotVersions.schoolId, schoolId),
        eq(resultSnapshotVersions.id, version.id),
      ),
    )
    .returning();
  if (!activated) throw new Error('Failed to activate snapshot version.');

  const [updatedPublication] = await tx
    .update(resultPublications)
    .set({
      status: 'PUBLISHED',
      currentVersion: version.version,
      currentSnapshotVersionId: version.id,
      accessPinHash: pinHash,
      staleSource: false,
      staleDetectedAt: null,
      staleReason: null,
      firstPublishedAt: publication.firstPublishedAt ?? now,
      lastPublishedAt: now,
      lastPublishedBy: actorId,
    })
    .where(
      and(
        eq(resultPublications.schoolId, schoolId),
        eq(resultPublications.id, publication.id),
      ),
    )
    .returning();
  if (!updatedPublication) throw new Error('Failed to update publication.');

  // Publishing is an explicit decision to release a result. Open the
  // school-level public portal gate in the same transaction, otherwise the
  // snapshot exists but the public directory/lookup filters it out while the
  // portal remains disabled. The setting can still be switched off later.
  await tx
    .update(schoolSettings)
    .set({ publicResultsEnabled: true, updatedBy: actorId })
    .where(
      and(
        eq(schoolSettings.schoolId, schoolId),
        eq(schoolSettings.publicResultsEnabled, false),
      ),
    );

  if (sheetIds.length > 0) {
    await tx
      .update(marksSheets)
      .set({
        status: 'PUBLISHED',
        firstPublishedAt: sql`coalesce(${marksSheets.firstPublishedAt}, now())`,
        lastModifiedBy: actorId,
      })
      .where(
        and(
          eq(marksSheets.schoolId, schoolId),
          inArray(marksSheets.id, sheetIds),
        ),
      );
  }



  return {
    publication: {
      id: updatedPublication.id,
      publicationType: updatedPublication.publicationType,
      status: updatedPublication.status,
      currentVersion: updatedPublication.currentVersion,
      currentSnapshotVersionId: updatedPublication.currentSnapshotVersionId,
      publishedAt: updatedPublication.lastPublishedAt,
      staleSource: updatedPublication.staleSource,
    },
    version: {
      id: activated.id,
      version: activated.version,
      checksum: activated.checksum,
      totalStudents: activated.totalStudents,
      sourceRevision: activated.sourceRevision,
      generatedAt: activated.generatedAt,
      activatedAt: activated.activatedAt,
    },
    supersededVersionId,
  };
}

function numericString(value: number, decimals: number): string {
  return value.toFixed(decimals);
}

export async function getReadiness(
  auth: AuthContext,
  query: ReadinessQuery,
) {
  requireAdminVerified(auth);
  if (query.publicationType !== 'EXAM_CLASS' || !query.examinationId) {
    throw validationError('Overall publications are available in the overall-results stage.');
  }
  const data = await loadExamResultData(db, auth.user.schoolId, {
    academicYearId: query.academicYearId,
    examinationId: query.examinationId,
  });
  const publication = await repo.findPublicationByScope(
    auth.user.schoolId,
    {
      publicationType: query.publicationType,
      academicYearId: query.academicYearId,
      examinationId: query.examinationId,
    },
    db,
  );
  assertPublishable(data, query.page, query.pageSize, query.incompleteClassId);
  const completionPercentage = data.expectedEntries === 0
    ? 0
    : Number(((data.completedEntries / data.expectedEntries) * 100).toFixed(2));
  return {
    publicationType: query.publicationType,
    publication: publicationSummary(publication),
    ready: true,
    report: {
      className: data.classes.map((entry) => entry.className).join(', '),
      classes: data.classes.map((entry) => ({ id: entry.classId, name: entry.className })),
      totalStudents: data.totalStudents,
      expectedEntries: data.expectedEntries,
      completedEntries: data.completedEntries,
      missingEntries: data.missingEntries,
      completionPercentage,
      incompleteStudents: data.incompleteStudents.length,
      pendingMarksheets: data.pendingMarksheets,
      rejectedMarksheets: data.rejectedMarksheets,
      unverifiedMarksheets: data.unverifiedMarksheets,
      validationErrors: [],
    },
  };
}

export interface PublishInput extends PublicationScope {
  accessPin?: string | null;
  disclosure?: Partial<PublicDisclosure>;
  reason?: string;
  idempotencyKey?: string;
}

function validateAccessPin(pin: string | null | undefined): void {
  if (pin === null || pin === undefined) return;
  if (!/^[A-Za-z0-9]{4,12}$/.test(pin)) {
    throw validationError('The result PIN must be 4 to 12 letters or digits.');
  }
}

type OverallExamSource = {
  publicationId: string;
  snapshotVersionId: string;
  version: number;
  checksum: string;
  examinationId: string;
  examinationName: string;
};

async function listOverallExamSources(
  tx: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
): Promise<OverallExamSource[]> {
  const pubs = await tx
    .select({
      publicationId: resultPublications.id,
      snapshotVersionId: resultPublications.currentSnapshotVersionId,
      currentVersion: resultPublications.currentVersion,
      examinationId: resultPublications.examinationId,
      examinationName: examinations.name,
    })
    .from(resultPublications)
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .where(
      and(
        eq(resultPublications.schoolId, schoolId),
        eq(resultPublications.academicYearId, academicYearId),
        eq(resultPublications.publicationType, 'EXAM_CLASS'),
        eq(resultPublications.status, 'PUBLISHED'),
        sql`${resultPublications.currentSnapshotVersionId} is not null`,
        sql`${resultPublications.examinationId} is not null`,
      ),
    );

  const sources: OverallExamSource[] = [];
  for (const pub of pubs) {
    if (!pub.snapshotVersionId || !pub.examinationId) continue;
    const [hasClass] = await tx
      .select({ id: publishedResultSnapshots.id })
      .from(publishedResultSnapshots)
      .where(
        and(
          eq(publishedResultSnapshots.schoolId, schoolId),
          eq(publishedResultSnapshots.snapshotVersionId, pub.snapshotVersionId),
          eq(publishedResultSnapshots.classId, classId),
        ),
      )
      .limit(1);
    if (!hasClass) continue;
    const [version] = await tx
      .select({ checksum: resultSnapshotVersions.checksum })
      .from(resultSnapshotVersions)
      .where(
        and(
          eq(resultSnapshotVersions.schoolId, schoolId),
          eq(resultSnapshotVersions.id, pub.snapshotVersionId),
        ),
      )
      .limit(1);
    if (!version?.checksum) continue;
    sources.push({
      publicationId: pub.publicationId,
      snapshotVersionId: pub.snapshotVersionId,
      version: pub.currentVersion,
      checksum: version.checksum,
      examinationId: pub.examinationId,
      examinationName: pub.examinationName,
    });
  }

  sources.sort((a, b) => a.examinationName.localeCompare(b.examinationName, undefined, { numeric: true }));
  return sources;
}

async function syncOverallSnapshotsForExamPublish(
  tx: DbExecutor,
  args: {
    schoolId: string;
    academicYearId: string;
    examId: string;
    examName: string;
    actorId: string;
    now: Date;
    classes: ExamResultData['classes'];
  },
): Promise<void> {
  for (const classEntry of args.classes) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`publication:${args.schoolId}:OVERALL_CLASS:${args.academicYearId}:${classEntry.classId}`}, 0))`,
    );

    let publication = await repo.findPublicationByScope(
      args.schoolId,
      {
        publicationType: 'OVERALL_CLASS',
        academicYearId: args.academicYearId,
        examinationId: null,
        classId: classEntry.classId,
      },
      tx,
    );
    if (!publication) {
      const [inserted] = await tx
        .insert(resultPublications)
        .values({
          schoolId: args.schoolId,
          academicYearId: args.academicYearId,
          publicationType: 'OVERALL_CLASS',
          examinationId: null,
          classId: classEntry.classId,
          createdBy: args.actorId,
          status: 'UNPUBLISHED',
        })
        .returning();
      publication = inserted!;
    }

    const sources = await listOverallExamSources(tx, args.schoolId, args.academicYearId, classEntry.classId);
    if (sources.length === 0) {
      if (publication.currentSnapshotVersionId) {
        await tx
          .update(resultSnapshotVersions)
          .set({ status: 'RETIRED', retiredAt: args.now })
          .where(
            and(
              eq(resultSnapshotVersions.schoolId, args.schoolId),
              eq(resultSnapshotVersions.id, publication.currentSnapshotVersionId),
              eq(resultSnapshotVersions.status, 'ACTIVE'),
            ),
          );
      }
      await tx
        .update(resultPublications)
        .set({
          status: 'UNPUBLISHED',
          currentSnapshotVersionId: null,
          currentVersion: publication.currentVersion,
          staleSource: false,
          staleDetectedAt: null,
          staleReason: null,
          lastUnpublishedAt: args.now,
          lastUnpublishedBy: args.actorId,
        })
        .where(and(eq(resultPublications.schoolId, args.schoolId), eq(resultPublications.id, publication.id)));
      continue;
    }

    const sourceRows = await Promise.all(
      sources.map(async (source) => {
        const rows = await tx
          .select()
          .from(publishedResultSnapshots)
          .where(
            and(
              eq(publishedResultSnapshots.schoolId, args.schoolId),
              eq(publishedResultSnapshots.snapshotVersionId, source.snapshotVersionId),
              eq(publishedResultSnapshots.classId, classEntry.classId),
            ),
          );
        return { source, rows };
      }),
    );

    type OverallAgg = {
      studentId: string;
      studentName: string;
      rollNumber: string;
      examResults: Array<Record<string, unknown>>;
      totalObtainedHundredths: number;
      totalFullHundredths: number;
      subjectMap: Map<string, { subjectId: string; name: string; fullMarksHundredths: number; obtainedHundredths: number; included: boolean }>;
      anyFail: boolean;
    };
    const byStudent = new Map<string, OverallAgg>();
    for (const { source, rows } of sourceRows) {
      for (const row of rows) {
        const existing = byStudent.get(row.studentId) ?? {
          studentId: row.studentId,
          studentName: row.studentName,
          rollNumber: row.rollNumber,
          examResults: [] as Array<Record<string, unknown>>,
          totalObtainedHundredths: 0,
          totalFullHundredths: 0,
          subjectMap: new Map<string, { subjectId: string; name: string; fullMarksHundredths: number; obtainedHundredths: number; included: boolean }>(),
          anyFail: false,
        };
        // keep latest non-empty name/roll
        existing.studentName = row.studentName || existing.studentName;
        existing.rollNumber = row.rollNumber || existing.rollNumber;

        const totalObtained = numberValue(row.totalObtained);
        const totalFull = numberValue(row.totalFull);
        existing.totalObtainedHundredths += Math.round(totalObtained * 100);
        existing.totalFullHundredths += Math.round(totalFull * 100);
        if (row.resultStatus === 'FAIL') existing.anyFail = true;
        existing.examResults.push({
          examinationId: source.examinationId,
          examinationName: source.examinationName,
          totalObtained,
          totalFull,
          percentage: numberValue(row.percentage),
          grade: row.grade ?? null,
          resultStatus: row.resultStatus,
          rank: row.rank ?? null,
        });

        const subjects = (row.subjectResults as Array<Record<string, unknown>>) ?? [];
        for (const subject of subjects) {
          const subjectId = String(subject.subjectId ?? '');
          if (!subjectId) continue;
          const prev = existing.subjectMap.get(subjectId) ?? {
            subjectId,
            name: String(subject.name ?? ''),
            fullMarksHundredths: 0,
            obtainedHundredths: 0,
            included: false,
          };
          const included = Boolean(subject.includedInAggregate);
          const fullMarks = numberValue(subject.fullMarks as number | string | null | undefined);
          const obtained = subject.obtained === null || subject.obtained === undefined
            ? null
            : numberValue(subject.obtained as number | string | null | undefined);
          if (included) {
            prev.included = true;
            prev.fullMarksHundredths += Math.round(fullMarks * 100);
            prev.obtainedHundredths += Math.round((obtained ?? 0) * 100);
          }
          prev.name = String(subject.name ?? prev.name);
          existing.subjectMap.set(subjectId, prev);
        }

        byStudent.set(row.studentId, existing);
      }
    }

    const overallBands = classEntry.data.overallBands;
    const calculated: CalculatedStudent[] = [];
    for (const agg of byStudent.values()) {
      const totalObtained = roundScaled(agg.totalObtainedHundredths / 100, 'HALF_UP', 2);
      const totalFull = roundScaled(agg.totalFullHundredths / 100, 'HALF_UP', 2);
      const percentageRaw = totalFull > 0 ? (totalObtained / totalFull) * 100 : 0;
      const percentage = roundScaled(percentageRaw, 'HALF_UP', 2);
      const band = overallBands.length > 0 ? bandForPercentage(overallBands, percentage) : null;
      const grade = band?.grade ?? gradeForPercentage(overallBands, percentage);
      const gradePoint = band?.gradePoint ?? null;
      const minOverallPct = EXAM_RESULT_RULES.overallPass.aggregatePercentage ?? EXAM_RESULT_RULES.subjectPass.minPercentage;
      const resultStatus: 'PASS' | 'FAIL' =
        agg.anyFail || percentage < minOverallPct ? 'FAIL' : 'PASS';

      const subjectResults = [...agg.subjectMap.values()]
        .filter((s) => s.included)
        .map((s) => {
          const fullMarks = roundScaled(s.fullMarksHundredths / 100, 'HALF_UP', 2);
          const obtained = roundScaled(s.obtainedHundredths / 100, 'HALF_UP', 2);
          const pct = fullMarks > 0 ? roundScaled((obtained / fullMarks) * 100, 'HALF_UP', 2) : 0;
          const sBand = overallBands.length > 0 ? bandForPercentage(overallBands, pct) : null;
          return {
            subjectId: s.subjectId,
            name: s.name,
            fullMarks,
            obtained,
            percentage: pct,
            grade: sBand?.grade ?? null,
            gradePoint: sBand?.gradePoint ?? null,
            outcome: sBand ? (sBand.isPass ? 'PASS' : 'FAIL') : (pct >= EXAM_RESULT_RULES.subjectPass.minPercentage ? 'PASS' : 'FAIL'),
            includedInAggregate: true,
            isOptional: false,
            evaluations: [],
            components: [],
          };
        });

      calculated.push({
        classId: classEntry.classId,
        studentId: agg.studentId,
        studentName: agg.studentName,
        rollNumber: agg.rollNumber,
        result: {
          subjects: subjectResults as any,
          totalFull,
          totalObtained,
          percentage,
          percentageRaw,
          grade,
          gradePoint,
          resultStatus,
          includedSubjects: subjectResults.length,
          absentSubjects: 0,
          exemptedSubjects: 0,
          policyVersion: EXAM_RESULT_RULES.version,
        },
        rank: null,
        rankTied: false,
      });
    }

    assignPercentageRanks(calculated);

    // clear existing in-flight for this overall publication
    const inFlight = await tx
      .select({ id: resultSnapshotVersions.id })
      .from(resultSnapshotVersions)
      .where(
        and(
          eq(resultSnapshotVersions.schoolId, args.schoolId),
          eq(resultSnapshotVersions.publicationId, publication.id),
          inArray(resultSnapshotVersions.status, ['STAGING', 'READY'] as any),
        ),
      );
    for (const version of inFlight) {
      await tx.delete(publishedResultSnapshots).where(
        and(
          eq(publishedResultSnapshots.schoolId, args.schoolId),
          eq(publishedResultSnapshots.snapshotVersionId, version.id),
        ),
      );
      await tx.delete(resultSnapshotClassSummaries).where(
        and(
          eq(resultSnapshotClassSummaries.schoolId, args.schoolId),
          eq(resultSnapshotClassSummaries.snapshotVersionId, version.id),
        ),
      );
      await tx.delete(resultSnapshotSubjectStatistics).where(
        and(
          eq(resultSnapshotSubjectStatistics.schoolId, args.schoolId),
          eq(resultSnapshotSubjectStatistics.snapshotVersionId, version.id),
        ),
      );
      await tx.delete(resultSnapshotVersions).where(
        and(
          eq(resultSnapshotVersions.schoolId, args.schoolId),
          eq(resultSnapshotVersions.id, version.id),
        ),
      );
    }

    const versionNumber = (publication.currentVersion ?? 0) + 1;
    const [insertedVersion] = await tx
      .insert(resultSnapshotVersions)
      .values({
        schoolId: args.schoolId,
        publicationId: publication.id,
        version: versionNumber,
        snapshotDataVersion: 1,
        status: 'STAGING',
        calculationConfig: {
          algorithmVersion: 1,
          publicationType: 'OVERALL_CLASS',
          academicYearId: args.academicYearId,
          classId: classEntry.classId,
          sourceExamIds: sources.map((s) => s.examinationId),
        },
        gradingSnapshot: classEntry.data.gradingSnapshot,
        disclosureSnapshot: DEFAULT_DISCLOSURE,
        sourceSnapshotReferences: sources.map((s) => ({
          examinationId: s.examinationId,
          examinationName: s.examinationName,
          publicationId: s.publicationId,
          snapshotVersionId: s.snapshotVersionId,
          version: s.version,
          checksum: s.checksum,
        })),
        totalStudents: calculated.length,
        sourceRevision: sha256Hex(JSON.stringify(sources.map((s) => `${s.publicationId}:${s.snapshotVersionId}:${s.checksum}`))),
        checksum: null,
        generatedAt: args.now,
        generatedBy: args.actorId,
      })
      .returning();
    if (!insertedVersion) continue;

    const snapshotRows = calculated.map((row) => ({
      schoolId: args.schoolId,
      publicationId: publication!.id,
      snapshotVersionId: insertedVersion.id,
      studentId: row.studentId,
      classId: classEntry.classId,
      studentName: row.studentName,
      rollNumber: row.rollNumber,
      subjectResults: row.result.subjects,
      examResults: byStudent.get(row.studentId)?.examResults ?? [],
      totalObtained: numericString(row.result.totalObtained, 2),
      totalFull: numericString(row.result.totalFull, 2),
      percentage: numericString(row.result.percentage, 2),
      percentageUnrounded: numericString(row.result.percentageRaw, 6),
      grade: row.result.grade,
      gradePoint: row.result.gradePoint === null ? null : numericString(row.result.gradePoint, 2),
      resultStatus: row.result.resultStatus,
      rank: row.rank,
      rankTied: row.rankTied,
      includedSubjects: row.result.includedSubjects,
      absentSubjects: row.result.absentSubjects,
      exemptedSubjects: row.result.exemptedSubjects,
      promotionStatus: null,
      remarks: null,
    }));

    if (snapshotRows.length > 0) {
      await tx.insert(publishedResultSnapshots).values(snapshotRows);
    }

    const summary = (() => {
      const percentages = calculated.map((r) => r.result.percentage);
      const passed = calculated.filter((r) => r.result.resultStatus === 'PASS').length;
      const failed = calculated.filter((r) => r.result.resultStatus === 'FAIL').length;
      const average = percentages.length ? percentages.reduce((s, v) => s + v, 0) / percentages.length : null;
      const gradeDistribution: Record<string, number> = {};
      for (const r of calculated) {
        const g = r.result.grade ?? 'UNGRADED';
        gradeDistribution[g] = (gradeDistribution[g] ?? 0) + 1;
      }
      return {
        totalStudents: calculated.length,
        appearedStudents: calculated.length,
        passedStudents: passed,
        failedStudents: failed,
        absentStudents: 0,
        promotedStudents: 0,
        retainedStudents: 0,
        passPercentage: calculated.length ? Number(((passed / calculated.length) * 100).toFixed(2)) : null,
        averagePercentage: average === null ? null : Number(average.toFixed(2)),
        highestPercentage: percentages.length ? Number(Math.max(...percentages).toFixed(2)) : null,
        lowestPercentage: percentages.length ? Number(Math.min(...percentages).toFixed(2)) : null,
        gradeDistribution,
      };
    })();

    await tx.insert(resultSnapshotClassSummaries).values({
      schoolId: args.schoolId,
      snapshotVersionId: insertedVersion.id,
      classId: classEntry.classId,
      totalStudents: summary.totalStudents,
      appearedStudents: summary.appearedStudents,
      passedStudents: summary.passedStudents,
      failedStudents: summary.failedStudents,
      absentStudents: summary.absentStudents,
      promotedStudents: summary.promotedStudents,
      retainedStudents: summary.retainedStudents,
      passPercentage: summary.passPercentage === null ? null : numericString(summary.passPercentage, 2),
      averagePercentage: summary.averagePercentage === null ? null : numericString(summary.averagePercentage, 2),
      highestPercentage: summary.highestPercentage === null ? null : numericString(summary.highestPercentage, 2),
      lowestPercentage: summary.lowestPercentage === null ? null : numericString(summary.lowestPercentage, 2),
      gradeDistribution: summary.gradeDistribution,
    });

    const checksum = sha256Hex(
      JSON.stringify(
        snapshotRows
          .map((row) => ({
            classId: row.classId,
            studentId: row.studentId,
            rollNumber: row.rollNumber,
            totalObtained: row.totalObtained,
            totalFull: row.totalFull,
            percentage: row.percentage,
            grade: row.grade,
            resultStatus: row.resultStatus,
            rank: row.rank,
            exams: row.examResults,
            subjects: row.subjectResults,
          }))
          .sort((a, b) => String(a.studentId).localeCompare(String(b.studentId))),
      ),
    );
    await tx
      .update(resultSnapshotVersions)
      .set({ checksum })
      .where(
        and(
          eq(resultSnapshotVersions.schoolId, args.schoolId),
          eq(resultSnapshotVersions.id, insertedVersion.id),
        ),
      );

    // supersede old active overall version
    if (publication.currentSnapshotVersionId && publication.currentSnapshotVersionId !== insertedVersion.id) {
      await tx
        .update(resultSnapshotVersions)
        .set({ status: 'SUPERSEDED', supersededAt: args.now })
        .where(
          and(
            eq(resultSnapshotVersions.schoolId, args.schoolId),
            eq(resultSnapshotVersions.id, publication.currentSnapshotVersionId),
            eq(resultSnapshotVersions.status, 'ACTIVE'),
          ),
        );
    }

    await tx
      .update(resultSnapshotVersions)
      .set({ status: 'ACTIVE', checksum, activatedAt: args.now, activatedBy: args.actorId })
      .where(and(eq(resultSnapshotVersions.schoolId, args.schoolId), eq(resultSnapshotVersions.id, insertedVersion.id)));

    await tx
      .update(resultPublications)
      .set({
        status: 'PUBLISHED',
        currentVersion: versionNumber,
        currentSnapshotVersionId: insertedVersion.id,
        staleSource: false,
        staleDetectedAt: null,
        staleReason: null,
        firstPublishedAt: publication.firstPublishedAt ?? args.now,
        lastPublishedAt: args.now,
        lastPublishedBy: args.actorId,
      })
      .where(and(eq(resultPublications.schoolId, args.schoolId), eq(resultPublications.id, publication.id)));
  }
}

export async function publishExamClass(
  auth: AuthContext,
  input: PublishInput,
  meta: RequestMeta,
) {
  requireAdminVerified(auth);
  validateAccessPin(input.accessPin);
  if (input.publicationType !== 'EXAM_CLASS' || !input.examinationId) {
    throw validationError('Overall publications are available in the overall-results stage.');
  }
  const examinationId = input.examinationId;
  const schoolId = auth.user.schoolId;
  const txResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`publication:${schoolId}:EXAM_CLASS:${examinationId}`}, 0))`,
    );
    let publication = await repo.findPublicationByScope(
      schoolId,
      {
        publicationType: 'EXAM_CLASS',
        academicYearId: input.academicYearId,
        examinationId,
      },
      tx,
    );
    if (publication?.status === 'PUBLISHED' && !input.reason) {
      throw new AppError(
        'INVALID_STATE_TRANSITION',
        409,
        'A reason is required to republish an active publication.',
      );
    }

    const inFlight = publication
      ? await tx
          .select()
          .from(resultSnapshotVersions)
          .where(
            and(
              eq(resultSnapshotVersions.schoolId, schoolId),
              eq(resultSnapshotVersions.publicationId, publication.id),
              eq(resultSnapshotVersions.status, 'STAGING'),
            ),
          )
      : [];
    if (inFlight.length > 0) {
      throw new AppError('PUBLICATION_IN_PROGRESS', 409, 'A publication version is already being generated.');
    }

    const now = new Date();
    if (!publication) {
      const [inserted] = await tx
        .insert(resultPublications)
        .values({
          schoolId,
          academicYearId: input.academicYearId,
          publicationType: 'EXAM_CLASS',
          examinationId,
          createdBy: auth.user.id,
          status: 'UNPUBLISHED',
        })
        .returning();
      publication = inserted!;
    }

    const settings = await repo.findSchoolSettings(schoolId, tx);
    const disclosure = mergeDisclosure(settings?.disclosure, input.disclosure);
    const pinHash =
      input.accessPin === null
        ? null
        : input.accessPin !== undefined
          ? await hashPassword(input.accessPin)
          : publication.accessPinHash;

    // Publishing generates and freezes one snapshot for every class of the
    // exam. Ranking happens only here, while the snapshot is written.
    const data = await loadExamResultData(tx, schoolId, {
      academicYearId: input.academicYearId,
      examinationId,
    });
    assertPublishable(data);

    const { version } = await writeExamSnapshotVersion(tx, {
      schoolId,
      publication,
      data,
      actorId: auth.user.id,
      version: publication.currentVersion + 1,
      disclosure,
      now,
    });

    const recheck = await loadExamResultData(tx, schoolId, {
      academicYearId: input.academicYearId,
      examinationId,
    });
    if (recheck.sourceRevision !== data.sourceRevision) {
      throw new AppError('SOURCE_CHANGED', 409, 'The source data changed while publishing. Run readiness again.');
    }

    const result = await activatePreparedSnapshot(tx, {
      schoolId,
      publication,
      version,
      sheetIds: data.classes.flatMap((entry) => entry.data.sheets.map((sheet) => sheet.id)),
      pinHash,
      actorId: auth.user.id,
      actorRole: auth.user.role,
      reason: input.reason ?? null,
      meta,
    });
    await tx
      .update(examinations)
      .set({ status: 'LOCKED' })
      .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, examinationId)));

    return { result, data, now };
  });

  try {
    await db.transaction(async (tx) => {
      await syncOverallSnapshotsForExamPublish(tx, {
        schoolId,
        academicYearId: input.academicYearId,
        examId: examinationId,
        examName: txResult.data.exam.examName,
        actorId: auth.user.id,
        now: txResult.now,
        classes: txResult.data.classes,
      });
    });
  } catch (error) {
    // Exam publish already succeeded; overall snapshot sync should not block it.
    console.error('Failed to sync overall snapshot after exam publish', {
      schoolId,
      examinationId,
      error,
    });
  }

  const result = txResult.result;
  await invalidatePublicResultsCache();
  return result;
}

export async function unpublish(
  auth: AuthContext,
  publicationId: string,
  reason: string,
  meta: RequestMeta,
) {
  requireAdminVerified(auth);
  const schoolId = auth.user.schoolId;
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`publication:${schoolId}:${publicationId}`}, 0))`,
    );
    const [publication] = await tx
      .select()
      .from(resultPublications)
      .where(
        and(
          eq(resultPublications.schoolId, schoolId),
          eq(resultPublications.id, publicationId),
        ),
      )
      .limit(1);
    if (!publication) throw notFound('Publication not found.');
    if (publication.status !== 'PUBLISHED') {
      throw new AppError('PUBLICATION_NOT_ACTIVE', 409, 'This publication is not currently active.');
    }
    const now = new Date();
    let retiredVersionId: string | null = null;
    if (publication.currentSnapshotVersionId) {
      const [retired] = await tx
        .update(resultSnapshotVersions)
        .set({ status: 'RETIRED', retiredAt: now, retiredBy: auth.user.id })
        .where(
          and(
            eq(resultSnapshotVersions.schoolId, schoolId),
            eq(resultSnapshotVersions.id, publication.currentSnapshotVersionId),
            eq(resultSnapshotVersions.status, 'ACTIVE'),
          ),
        )
        .returning({ id: resultSnapshotVersions.id });
      retiredVersionId = retired?.id ?? null;
    }
    const [updated] = await tx
      .update(resultPublications)
      .set({
        status: 'UNPUBLISHED',
        lastUnpublishedAt: now,
        lastUnpublishedBy: auth.user.id,
        lastUnpublishReason: reason,
      })
      .where(
        and(
          eq(resultPublications.schoolId, schoolId),
          eq(resultPublications.id, publicationId),
        ),
      )
      .returning();
    const revoked = await tx
      .update(resultDownloadTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(resultDownloadTokens.schoolId, schoolId),
          eq(resultDownloadTokens.publicationId, publicationId),
          sql`${resultDownloadTokens.usedAt} is null`,
          sql`${resultDownloadTokens.revokedAt} is null`,
        ),
      )
      .returning({ id: resultDownloadTokens.id });

    // Unpublishing unlocks the exam and returns its marksheets to the verified
    // state so marks can be corrected before the next publication.
    let affectedClasses: Array<{ classId: string; className: string }> = [];
    if (publication.examinationId) {
      await tx
        .update(examinations)
        .set({ status: 'UNLOCKED' })
        .where(
          and(
            eq(examinations.schoolId, schoolId),
            eq(examinations.id, publication.examinationId),
          ),
        );
      const configIds = await tx
        .select({ id: examSubjectConfigurations.id })
        .from(examSubjectConfigurations)
        .innerJoin(
          examClassConfigurations,
          and(
            eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
            eq(
              examClassConfigurations.id,
              examSubjectConfigurations.examClassConfigurationId,
            ),
          ),
        )
        .where(
          and(
            eq(examClassConfigurations.schoolId, schoolId),
            eq(examClassConfigurations.examinationId, publication.examinationId),
          ),
        );
      affectedClasses = await tx
        .select({ classId: examClassConfigurations.classId, className: classes.name })
        .from(examClassConfigurations)
        .innerJoin(
          classes,
          and(
            eq(classes.schoolId, examClassConfigurations.schoolId),
            eq(classes.id, examClassConfigurations.classId),
          ),
        )
        .where(
          and(
            eq(examClassConfigurations.schoolId, schoolId),
            eq(examClassConfigurations.examinationId, publication.examinationId),
          ),
        );
      if (configIds.length > 0) {
        await tx
          .update(marksSheets)
          .set({ status: 'VERIFIED', lastModifiedBy: auth.user.id })
          .where(
            and(
              eq(marksSheets.schoolId, schoolId),
              inArray(marksSheets.examSubjectConfigurationId, configIds.map((row) => row.id)),
              eq(marksSheets.status, 'PUBLISHED'),
            ),
          );
      }
    }

    return {
      publication: {
        id: updated!.id,
        status: updated!.status,
        currentVersion: updated!.currentVersion,
        lastUnpublishedAt: updated!.lastUnpublishedAt,
        lastUnpublishReason: updated!.lastUnpublishReason,
      },
      revokedDownloadTokens: revoked.length,
      dependentOverallPublicationsMarkedStale: [],
      _internal: {
        academicYearId: publication.academicYearId,
        examinationId: publication.examinationId,
        affectedClasses,
      },
    };
  });

  // Rewrite overall snapshots after exam unpublish so annual results reflect
  // the remaining published exams (no stale overall left behind).
  if (result._internal?.examinationId && result._internal.affectedClasses.length > 0) {
    try {
      const defaultScheme = await repo.findDefaultGradingScheme(schoolId);
      const overallBands = defaultScheme?.bands?.length
        ? bandsForSubject(defaultScheme.bands, defaultScheme.scheme.id)
        : [];
      await db.transaction(async (tx) => {
        await syncOverallSnapshotsForExamPublish(tx, {
          schoolId,
          academicYearId: result._internal.academicYearId,
          examId: result._internal.examinationId!,
          examName: '',
          actorId: auth.user.id,
          now: new Date(),
          classes: result._internal.affectedClasses.map((c) => ({
            classId: c.classId,
            className: c.className,
            data: {
              overallBands,
              gradingSnapshot: {
                overallSchemeId: defaultScheme?.scheme.id ?? null,
                overallBands,
                bySubject: [],
              },
            } as any,
          })) as any,
        });
      });
    } catch (error) {
      console.error('Failed to sync overall snapshot after exam unpublish', {
        schoolId,
        publicationId,
        error,
      });
    }
  }

  await invalidatePublicResultsCache();
  const { _internal, ...response } = result as any;
  return response;
}

export async function republish(
  auth: AuthContext,
  publicationId: string,
  body: Omit<PublishInput, 'publicationType' | 'academicYearId' | 'classId' | 'examinationId'>,
  meta: RequestMeta,
) {
  requireAdminVerified(auth);
  const publication = await repo.findPublicationById(auth.user.schoolId, publicationId);
  if (!publication) throw notFound('Publication not found.');
  if (!body.reason) {
    throw validationError('A reason is required to republish.');
  }
  return publishExamClass(
    auth,
    {
      publicationType: publication.publication.publicationType,
      academicYearId: publication.publication.academicYearId,
      examinationId: publication.publication.examinationId,
      accessPin: body.accessPin,
      disclosure: body.disclosure,
      reason: body.reason,
      idempotencyKey: body.idempotencyKey,
    },
    meta,
  );
}

function versionSummary(version: ResultSnapshotVersion) {
  return {
    id: version.id,
    version: version.version,
    status: version.status,
    snapshotDataVersion: version.snapshotDataVersion,
    totalStudents: version.totalStudents,
    checksum: version.checksum,
    sourceRevision: version.sourceRevision,
    generatedAt: version.generatedAt,
    generatedBy: version.generatedBy,
    activatedAt: version.activatedAt,
    activatedBy: version.activatedBy,
    supersededAt: version.supersededAt,
    retiredAt: version.retiredAt,
    snapshotRowsPurgedAt: version.snapshotRowsPurgedAt,
    failureCode: version.failureCode,
    failureMessage: version.failureMessage,
  };
}

export async function listPublicationRows(
  auth: AuthContext,
  filters: {
    academicYearId?: string;
    publicationType?: 'EXAM_CLASS' | 'OVERALL_CLASS';
    examinationId?: string;
    classId?: string;
    status?: 'UNPUBLISHED' | 'PUBLISHED';
    staleSource?: boolean;
  },
) {
  requireAdminVerified(auth);
  const rows = await repo.listPublications(auth.user.schoolId, filters);
  return rows.map((row) => ({
    ...row.publication,
    academicYearName: row.academicYearName,
    className: row.className,
    examinationName: row.examName,
  }));
}

export async function getPublicationDetail(auth: AuthContext, publicationId: string) {
  requireAdminVerified(auth);
  const row = await repo.findPublicationById(auth.user.schoolId, publicationId);
  if (!row) throw notFound('Publication not found.');
  const versions = await repo.listVersions(auth.user.schoolId, publicationId);
  const current = row.publication.currentSnapshotVersionId
    ? versions.find((version) => version.id === row.publication.currentSnapshotVersionId) ?? null
    : null;
  return {
    publication: {
      ...row.publication,
      academicYearName: row.academicYearName,
      className: row.className,
      examinationName: row.examName,
      examStatus: row.examStatus,
      schoolName: row.schoolName,
      schoolSlug: row.schoolSlug,
    },
    currentVersion: current
      ? {
          ...versionSummary(current),
          calculationConfig: current.calculationConfig,
          gradingSnapshot: current.gradingSnapshot,
          disclosureSnapshot: current.disclosureSnapshot,
          sourceSnapshotReferences: current.sourceSnapshotReferences,
        }
      : null,
    versionHistory: versions.map(versionSummary),
  };
}

export async function getPublicationVersions(auth: AuthContext, publicationId: string) {
  requireAdminVerified(auth);
  const publication = await repo.findPublicationById(auth.user.schoolId, publicationId);
  if (!publication) throw notFound('Publication not found.');
  const versions = await repo.listVersions(auth.user.schoolId, publicationId);
  return versions.map(versionSummary);
}

async function resolveVersion(
  schoolId: string,
  publicationId: string,
  versionId?: string,
) {
  const publication = await repo.findPublicationById(schoolId, publicationId);
  if (!publication) throw notFound('Publication not found.');
  const version = versionId
    ? await repo.findSnapshotVersion(schoolId, publicationId, versionId)
    : await repo.findCurrentVersion(schoolId, publication.publication);
  if (!version) throw notFound('Snapshot version not found.');
  if (version.snapshotRowsPurgedAt) {
    throw new AppError('SNAPSHOT_NOT_AVAILABLE', 410, 'Snapshot rows for this version are no longer available.');
  }
  return { publication, version };
}

export async function getSnapshotRows(
  auth: AuthContext,
  publicationId: string,
  versionId: string,
  page: number,
  pageSize: number,
) {
  requireAdminVerified(auth);
  const { version } = await resolveVersion(auth.user.schoolId, publicationId, versionId);
  const result = await repo.listSnapshotRows(auth.user.schoolId, version.id, page, pageSize);
  return {
    versionId: version.id,
    version: version.version,
    rows: result.rows,
    pagination: {
      page,
      limit: pageSize,
      total: result.total,
      totalPages: Math.max(1, Math.ceil(result.total / pageSize)),
    },
  };
}

export async function getClassSummary(
  auth: AuthContext,
  publicationId: string,
  versionId: string,
) {
  requireAdminVerified(auth);
  const { version } = await resolveVersion(auth.user.schoolId, publicationId, versionId);
  const summaries = await repo.listClassSummaries(auth.user.schoolId, version.id);
  if (summaries.length === 0) throw notFound('Class summaries not found for this version.');
  return summaries;
}

export async function getSubjectStatistics(
  auth: AuthContext,
  publicationId: string,
  versionId: string,
) {
  requireAdminVerified(auth);
  const { version } = await resolveVersion(auth.user.schoolId, publicationId, versionId);
  return repo.listSubjectStatistics(auth.user.schoolId, version.id);
}

export async function getMeritList(
  auth: AuthContext,
  publicationId: string,
  versionId: string | undefined,
  filter: string | undefined,
) {
  requireAdminVerified(auth);
  const { version, publication } = await resolveVersion(
    auth.user.schoolId,
    publicationId,
    versionId,
  );
  const rows = await repo.listSnapshotRowsForExport(auth.user.schoolId, version.id);
  const wanted = filter?.trim().toUpperCase();
  return rows
    .filter((row) => row.snapshot.resultStatus === 'PASS')
    .filter((row) => !wanted || wanted === 'ALL' || (row.snapshot.grade ?? '').toUpperCase() === wanted)
    .sort((a, b) => (a.snapshot.rank ?? 0) - (b.snapshot.rank ?? 0))
    .map((row) => ({
      rank: row.snapshot.rank,
      rankTied: row.snapshot.rankTied,
      studentName: row.snapshot.studentName,
      rollNumber: row.snapshot.rollNumber,
      totalObtained: row.snapshot.totalObtained,
      totalFull: row.snapshot.totalFull,
      percentage: row.snapshot.percentage,
      grade: row.snapshot.grade,
      resultStatus: row.snapshot.resultStatus,
      className: row.className,
      examinationName: publication.examName,
    }));
}

export async function getTabulation(
  auth: AuthContext,
  publicationId: string,
  versionId: string | undefined,
  classId?: string,
) {
  requireAdminVerified(auth);
  const { publication, version } = await resolveVersion(auth.user.schoolId, publicationId, versionId);
  const allRows = await repo.listSnapshotRowsForExport(auth.user.schoolId, version.id);
  const rows = classId ? allRows.filter((row) => row.snapshot.classId === classId) : allRows;

  // Preserve class subject order: compulsory first, optional last, then exam
  // schedule / creation order (same rule as the live class result sheet).
  // Prefer live exam-subject config for the class; fall back to frozen config order.
  const orderMeta = new Map<
    string,
    { isOptional: boolean; displayOrder: number; order: number; createdAt: number; examDate: string | null }
  >();

  const targetClassId = classId ?? (publication.publication.classId ?? undefined);
  const examId = publication.publication.examinationId ?? undefined;
  if (targetClassId && examId) {
    const subjectRows = await repo.listActiveSubjectRows(auth.user.schoolId, examId, targetClassId);
    const components = await repo.listComponents(auth.user.schoolId, subjectRows.map((row) => row.config.id));
    const ordered = orderSubjectRows(subjectRows, components);
    ordered.forEach((row, index) => {
      const earliestExamDate = components
        .filter((component) => component.examSubjectConfigurationId === row.config.id && component.examDate)
        .map((component) => String(component.examDate))
        .sort()[0] ?? null;
      orderMeta.set(row.config.subjectId, {
        isOptional: row.config.isOptional === true,
        displayOrder: row.config.displayOrder,
        order: index,
        createdAt: row.config.createdAt.getTime(),
        examDate: earliestExamDate,
      });
    });
  }

  const config = version.calculationConfig as Record<string, unknown> | null | undefined;
  const configClasses = Array.isArray(config?.classes) ? (config!.classes as Array<Record<string, unknown>>) : [];
  const scopedClasses = classId
    ? configClasses.filter((entry) => String(entry.id ?? '') === classId)
    : configClasses;
  const configSubjects = (scopedClasses.length > 0 ? scopedClasses : configClasses).flatMap((entry) =>
    Array.isArray(entry.subjects) ? (entry.subjects as Array<Record<string, unknown>>) : [],
  );

  // Frozen snapshots created before evaluation metadata was added still keep
  // the component definitions here. Derive the evaluation types from them so
  // older versions can render the same subject/evaluation columns.
  const configEvaluationTypes = new Map<
    string,
    Array<{ type: string; label: string; fullMarks: number }>
  >();
  for (const subject of configSubjects) {
    const subjectId = String(subject.subjectId ?? '');
    if (!subjectId || !Array.isArray(subject.components)) continue;
    const totals = new Map<string, number>();
    for (const component of subject.components as Array<Record<string, unknown>>) {
      const type = String(component.type ?? '').toUpperCase();
      if (!type) continue;
      const maxMarks = numberValue(component.maxMarks as number | string | null);
      totals.set(type, (totals.get(type) ?? 0) + Math.round(maxMarks * 100));
    }
    if (totals.size === 0) continue;
    configEvaluationTypes.set(
      subjectId,
      [...totals.entries()]
        .sort(([a], [b]) => evaluationSortOrder(a) - evaluationSortOrder(b) || a.localeCompare(b))
        .map(([type, hundredths]) => ({
          type,
          label: EVALUATION_LABELS[type] ?? type,
          fullMarks: roundScaled(hundredths / 100, 'HALF_UP', 2),
        })),
    );
  }

  let configOrder = 0;
  for (const subject of configSubjects) {
    const subjectId = String(subject.subjectId ?? '');
    if (!subjectId || orderMeta.has(subjectId)) continue;
    orderMeta.set(subjectId, {
      isOptional: subject.isOptional === true,
      displayOrder:
        typeof subject.displayOrder === 'number' && Number.isFinite(subject.displayOrder)
          ? subject.displayOrder
          : Number.MAX_SAFE_INTEGER,
      order: configOrder,
      createdAt: Number.MAX_SAFE_INTEGER,
      examDate: null,
    });
    configOrder += 1;
  }

  const subjectMeta = new Map<
    string,
    {
      name: string;
      code: string | null;
      isOptional: boolean;
      displayOrder: number;
      order: number;
      createdAt: number;
      examDate: string | null;
      fullMarks: number;
      evaluationTypes: Array<{ type: string; label: string; fullMarks: number }>;
    }
  >();
  for (const row of rows) {
    for (const subject of row.snapshot.subjectResults as Array<Record<string, unknown>>) {
      const subjectId = String(subject.subjectId ?? '');
      if (!subjectId) continue;
      const existing = subjectMeta.get(subjectId);
      const order = orderMeta.get(subjectId);
      const fullMarksRaw = subject.fullMarks;
      const fullMarks =
        typeof fullMarksRaw === 'number' && Number.isFinite(fullMarksRaw)
          ? fullMarksRaw
          : typeof fullMarksRaw === 'string' && fullMarksRaw.trim() && Number.isFinite(Number(fullMarksRaw))
            ? Number(fullMarksRaw)
            : (existing?.fullMarks ?? 0);
      const rawEvaluations = Array.isArray(subject.evaluations)
        ? (subject.evaluations as Array<Record<string, unknown>>)
        : [];
      const evaluationTypesByName = new Map<
        string,
        { type: string; label: string; fullMarks: number }
      >();
      for (const entry of existing?.evaluationTypes ?? []) {
        evaluationTypesByName.set(entry.type, entry);
      }
      for (const evaluation of rawEvaluations) {
        const type = String(evaluation.type ?? 'OTHER').toUpperCase();
        if (!type) continue;
        const marksRaw = evaluation.fullMarks;
        const marks =
          typeof marksRaw === 'number' && Number.isFinite(marksRaw)
            ? marksRaw
            : typeof marksRaw === 'string' && marksRaw.trim() && Number.isFinite(Number(marksRaw))
              ? Number(marksRaw)
              : 0;
        if (!evaluationTypesByName.has(type)) {
          evaluationTypesByName.set(type, { type, label: EVALUATION_LABELS[type] ?? type, fullMarks: marks });
        }
      }
      if (evaluationTypesByName.size === 0) {
        for (const entry of configEvaluationTypes.get(subjectId) ?? []) {
          evaluationTypesByName.set(entry.type, entry);
        }
      }
      const evaluationTypes = [...evaluationTypesByName.values()].sort(
        (a, b) => evaluationSortOrder(a.type) - evaluationSortOrder(b.type) || a.type.localeCompare(b.type),
      );
      subjectMeta.set(subjectId, {
        name: String(subject.name ?? ''),
        code:
          typeof subject.code === 'string' && subject.code.trim()
            ? subject.code.trim()
            : (existing?.code ?? null),
        isOptional:
          order?.isOptional ?? (subject.isOptional === true ? true : (existing?.isOptional ?? false)),
        displayOrder:
          order?.displayOrder ??
          (typeof subject.displayOrder === 'number' && Number.isFinite(subject.displayOrder)
            ? (subject.displayOrder as number)
            : (existing?.displayOrder ?? Number.MAX_SAFE_INTEGER)),
        order: order?.order ?? (existing?.order ?? Number.MAX_SAFE_INTEGER),
        createdAt: order?.createdAt ?? (existing?.createdAt ?? Number.MAX_SAFE_INTEGER),
        examDate: order?.examDate ?? existing?.examDate ?? null,
        fullMarks,
        evaluationTypes,
      });
    }
  }
  const subjects = [...subjectMeta.entries()]
    .sort(([, a], [, b]) => {
      if (a.isOptional !== b.isOptional) return a.isOptional ? 1 : -1;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      if (a.examDate && b.examDate && a.examDate !== b.examDate) return a.examDate < b.examDate ? -1 : 1;
      if (a.examDate && !b.examDate) return -1;
      if (!a.examDate && b.examDate) return 1;
      if (a.order !== b.order) return a.order - b.order;
      if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    })
    .map(([id, meta]) => ({
      id,
      name: meta.name,
      code: meta.code,
      isOptional: meta.isOptional,
      displayOrder: meta.displayOrder,
      fullMarks: meta.fullMarks,
      evaluationTypes: meta.evaluationTypes,
    }));
  const tabulationRows = rows.map((row) => {
    const bySubject: Record<string, unknown> = {};
    for (const subject of row.snapshot.subjectResults as Array<Record<string, unknown>>) {
      const rawEvaluations = Array.isArray(subject.evaluations)
        ? (subject.evaluations as Array<Record<string, unknown>>).map((evaluation) => ({
            type: String(evaluation.type ?? 'OTHER').toUpperCase(),
            fullMarks: numberValue(evaluation.fullMarks as number | string | null),
            obtained:
              evaluation.obtained === null || evaluation.obtained === undefined
                ? null
                : numberValue(evaluation.obtained as number | string),
          }))
        : [];
      bySubject[String(subject.subjectId)] = {
        obtained: subject.obtained,
        grade: subject.grade,
        outcome: subject.outcome,
        includedInAggregate: subject.includedInAggregate,
        fullMarks: numberValue(subject.fullMarks as number | string | null),
        evaluations: rawEvaluations,
      };
    }
    return {
      classId: row.snapshot.classId,
      className: row.className,
      studentId: row.snapshot.studentId,
      studentName: row.snapshot.studentName,
      rollNumber: row.snapshot.rollNumber,
      subjects: bySubject,
      totalObtained: row.snapshot.totalObtained,
      totalFull: row.snapshot.totalFull,
      percentage: row.snapshot.percentage,
      grade: row.snapshot.grade,
      resultStatus: row.snapshot.resultStatus,
      rank: row.snapshot.rank,
    };
  });

  tabulationRows.sort((a, b) => {
    const rollCompare = String(a.rollNumber ?? '').localeCompare(String(b.rollNumber ?? ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (rollCompare !== 0) return rollCompare;
    return String(a.studentName ?? '').localeCompare(String(b.studentName ?? ''), undefined, {
      sensitivity: 'base',
    });
  });

  const usedSubjectIds = new Set<string>();
  for (const row of tabulationRows) {
    for (const [subjectId, mark] of Object.entries(row.subjects as Record<string, any>)) {
      const m = mark as
        | {
            obtained?: number | string | null;
            outcome?: string | null;
            evaluations?: Array<{ obtained?: number | string | null }>;
          }
        | undefined;
      if (!m) continue;
      if (m.obtained !== null && m.obtained !== undefined && m.outcome !== 'NOT_ENTERED') {
        usedSubjectIds.add(subjectId);
        continue;
      }
      if (m.outcome === 'ABSENT' || m.outcome === 'EXEMPT') usedSubjectIds.add(subjectId);
      if (
        (m.evaluations ?? []).some(
          (evaluation) => evaluation.obtained !== null && evaluation.obtained !== undefined,
        )
      ) {
        usedSubjectIds.add(subjectId);
      }
    }
  }
  const filteredSubjects = subjects.filter((subject) => usedSubjectIds.has(subject.id));

  return {
    versionId: version.id,
    version: version.version,
    subjects: filteredSubjects.length > 0 ? filteredSubjects : subjects,
    rows: tabulationRows,
  };
}

function resultNotFound() {
  return new AppError('RESULT_NOT_FOUND', 404, 'Result not found.');
}

function downloadInvalid() {
  return new AppError('DOWNLOAD_TOKEN_INVALID', 410, 'This download link is invalid or has expired.');
}

function publicSubjectStatus(outcome: unknown): 'PRESENT' | 'ABSENT' | 'EXEMPT' {
  if (outcome === 'ABSENT') return 'ABSENT';
  if (outcome === 'EXEMPT') return 'EXEMPT';
  return 'PRESENT';
}

function publicSubjectEvaluations(subject: Record<string, unknown>) {
  if (!Array.isArray(subject.evaluations)) return [];
  return (subject.evaluations as Array<Record<string, unknown>>).map((evaluation) => ({
    type: String(evaluation.type ?? 'OTHER'),
    fullMarks: numberValue(evaluation.fullMarks as number | string | null),
    obtained:
      evaluation.obtained === null || evaluation.obtained === undefined
        ? null
        : numberValue(evaluation.obtained as number | string),
  }));
}

function publicResultPayload(
  row: NonNullable<Awaited<ReturnType<typeof repo.findPublicSnapshot>>>,
  publication: ResultPublication,
  examinationName: string | null,
  academicYearName: string,
  className: string,
  disclosure: PublicDisclosure,
) {
  const result: Record<string, unknown> = {
    notice: disclosure.notice,
    type: publication.publicationType === 'EXAM_CLASS' ? 'EXAM' : 'OVERALL',
    examination: examinationName ? { name: examinationName } : null,
    academicYearName,
    className,
    publishedAt: publication.lastPublishedAt,
    version: publication.currentVersion,
    totalObtained: numberValue(row.snapshot.totalObtained),
    totalFull: numberValue(row.snapshot.totalFull),
    percentage: numberValue(row.snapshot.percentage),
  };
  if (disclosure.showSubjectMarks) {
    const config = row.version.calculationConfig as {
      subjects?: Array<{ components?: Array<{ type?: string }> }>;
      classes?: Array<{
        id: string;
        subjects?: Array<{ components?: Array<{ type?: string }> }>;
      }>;
    };
    const configSubjects =
      config.classes?.find((entry) => entry.id === row.snapshot.classId)?.subjects ??
      config.subjects ??
      [];
    result.evaluationTypes = Array.from(
      new Set(
        (configSubjects ?? []).flatMap((subject) =>
          (subject.components ?? [])
            .map((component) => component.type)
            .filter((type): type is string => Boolean(type)),
        ),
      ),
    );
    result.subjects = (row.snapshot.subjectResults as Array<Record<string, unknown>>).map(
      (subject) => ({
        name: String(subject.name ?? ''),
        fullMarks: numberValue(subject.fullMarks as number | string | null),
        obtained: subject.obtained === null ? null : numberValue(subject.obtained as number | string),
        ...(disclosure.showGrade ? { grade: subject.grade ?? null } : {}),
        status: publicSubjectStatus(subject.outcome),
        includedInAggregate: Boolean(subject.includedInAggregate),
        evaluations: publicSubjectEvaluations(subject),
      }),
    );
  }
  if (publication.publicationType === 'OVERALL_CLASS') {
    result.exams = row.snapshot.examResults ?? null;
  }
  if (disclosure.showGrade) {
    result.grade = row.snapshot.grade;
  }
  if (disclosure.showResultStatus) {
    result.resultStatus = row.snapshot.resultStatus;
  }
  if (disclosure.showRank) {
    result.rank = row.snapshot.rank;
  }
  if (row.snapshot.promotionStatus) {
    result.promotionStatus = row.snapshot.promotionStatus;
  }
  const gradingSnapshot = row.version.gradingSnapshot as {
    overallBands?: Array<Record<string, unknown>>;
  } | null;
  if (Array.isArray(gradingSnapshot?.overallBands)) {
    result.gradeBands = gradingSnapshot.overallBands
      .map((band) => ({
        grade: String(band.grade ?? ''),
        minPercentage: numberValue(band.minPercentage as number | string | null),
        maxPercentage: numberValue(band.maxPercentage as number | string | null),
      }))
      .filter((band) => band.grade.length > 0);
  }
  return {
    result,
    disclosure,
  };
}

interface PublicSchoolInfo {
  motto: string | null;
  branchName: string | null;
  trustName: string | null;
  affiliatedBoard: string | null;
  registrationNumber: string | null;
  udiseCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  district: string | null;
  block: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  registeredOn: string;
  logoUrl: string | null;
}

export async function getPublicDirectory(query: string | undefined) {
  return cachedJson(
    publicDirectoryCacheKey(query),
    PUBLIC_RESULTS_CACHE_TTL_SECONDS,
    () => loadPublicDirectory(query),
  );
}

async function loadPublicDirectory(query: string | undefined) {
  const [schoolRows, rows] = await Promise.all([
    repo.listPublicSchools(query),
    repo.listPublicDirectory(query),
  ]);
  const schools = new Map<
    string,
    {
      id: string;
      name: string;
      slug: string;
      city: string | null;
      activeAcademicYearId: string | null;
      activeAcademicYearName: string | null;
      info: PublicSchoolInfo;
      examResults: Array<Record<string, unknown>>;
      overallResults: Array<Record<string, unknown>>;
    }
  >();
  // Every registered school is listed, including those without publications yet.
  for (const row of schoolRows) {
    schools.set(row.id, {
      id: row.id,
      name: row.name,
      slug: row.slug,
      city: row.city,
      activeAcademicYearId: row.activeAcademicYearId,
      activeAcademicYearName: row.activeAcademicYearName,
      info: {
        motto: row.motto,
        branchName: row.branchName?.trim() || null,
        trustName: row.trustName,
        affiliatedBoard: row.affiliatedBoard,
        registrationNumber: row.registrationNumber,
        udiseCode: row.udiseCode,
        addressLine1: row.addressLine1,
        addressLine2: row.addressLine2,
        city: row.city,
        district: row.district,
        block: row.block,
        state: row.state,
        postalCode: row.postalCode,
        country: row.country,
        phone: row.phone,
        email: row.email,
        website: row.website,
        registeredOn: row.createdAt.toISOString(),
        logoUrl: row.publicDisclosure?.showSchoolLogo ? row.logoDataUrl : null,
      },
      examResults: [],
      overallResults: [],
    });
  }
  for (const row of rows) {
    const school = schools.get(row.schoolId);
    if (!school) continue;
    const entry = {
      academicYearId: row.academicYearId,
      academicYearName: row.academicYearName,
      classId: row.classId,
      className: row.className,
      publishedAt: row.publishedAt,
      requiresPin: row.hasPin,
    };
    if (row.publicationType === 'EXAM_CLASS') {
      school.examResults.push({
        examinationId: row.examinationId,
        examinationName: row.examinationName,
        ...entry,
      });
    } else {
      school.overallResults.push(entry);
    }
  }
  return { schools: [...schools.values()] };
}

export async function getPublicOptions(schoolId: string) {
  return cachedJson(
    publicOptionsCacheKey(schoolId),
    PUBLIC_RESULTS_CACHE_TTL_SECONDS,
    () => loadPublicOptions(schoolId),
  );
}

async function loadPublicOptions(schoolId: string) {
  const school = await repo.findSchoolForOptions(schoolId);
  if (!school) throw notFound('School not found.');
  const rows = await repo.listPublicOptions(schoolId);
  if (rows.length === 0) throw notFound('No published results are available for this school.');

  const academicYears = new Map<string, string>();
  const examResults = new Map<
    string,
    {
      examinationId?: string | null;
      examinationName: string | null;
      academicYearId: string;
      academicYearName: string;
      classes: Array<Record<string, unknown>>;
    }
  >();
  const overallResults = new Map<
    string,
    {
      academicYearId: string;
      academicYearName: string;
      classes: Array<Record<string, unknown>>;
    }
  >();

  for (const row of rows) {
    academicYears.set(row.publication.academicYearId, row.academicYearName);
    const classEntry = {
      classId: row.classId,
      className: row.className,
      publishedAt: row.publication.lastPublishedAt,
      requiresPin: row.publication.accessPinHash !== null,
    };
    if (row.publication.publicationType === 'EXAM_CLASS') {
      const key = `${row.publication.academicYearId}:${row.publication.examinationId}`;
      let group = examResults.get(key);
      if (!group) {
        group = {
          examinationId: row.publication.examinationId,
          examinationName: row.examinationName,
          academicYearId: row.publication.academicYearId,
          academicYearName: row.academicYearName,
          classes: [],
        };
        examResults.set(key, group);
      }
      group.classes.push(classEntry);
    } else {
      const key = row.publication.academicYearId;
      let group = overallResults.get(key);
      if (!group) {
        group = {
          academicYearId: row.publication.academicYearId,
          academicYearName: row.academicYearName,
          classes: [],
        };
        overallResults.set(key, group);
      }
      group.classes.push(classEntry);
    }
  }

  return {
    school: { id: school.id, name: school.name, slug: school.slug },
    academicYears: [...academicYears.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    examResults: [...examResults.values()],
    overallResults: [...overallResults.values()],
  };
}

export async function publicLookup(
  input: {
    schoolId: string;
    academicYearId: string;
    resultType: 'EXAM' | 'OVERALL';
    examinationId?: string;
    classId: string;
    rollNumber: string;
    dateOfBirth: string;
    pin?: string;
    captchaToken?: string;
  },
  meta: RequestMeta,
) {
  const publicationRow = await repo.findPublicPublication(input.schoolId, {
    academicYearId: input.academicYearId,
    classId: input.classId,
    resultType: input.resultType,
    examinationId: input.resultType === 'EXAM' ? input.examinationId ?? null : null,
  });
  if (!publicationRow) {
    throw resultNotFound();
  }
  const publication = publicationRow.publication;
  const currentSnapshotVersionId = publication.currentSnapshotVersionId;
  if (!currentSnapshotVersionId) {
    throw resultNotFound();
  }
  const snapshotRow = await repo.findPublicSnapshot(
    input.schoolId,
    publication.id,
    currentSnapshotVersionId,
    input.classId,
    input.rollNumber.trim(),
  );
  if (
    !snapshotRow ||
    snapshotRow.dateOfBirth !== input.dateOfBirth ||
    snapshotRow.version.status !== 'ACTIVE' ||
    snapshotRow.version.id !== currentSnapshotVersionId
  ) {
    throw resultNotFound();
  }
  if (publication.accessPinHash) {
    if (!input.pin || !(await verifyPassword(publication.accessPinHash, input.pin))) {
      throw resultNotFound();
    }
  }
  const disclosure = mergeDisclosure(
    snapshotRow.version.disclosureSnapshot,
    undefined,
  );
  const payload = publicResultPayload(
    snapshotRow,
    publication,
    publicationRow.examName,
    publicationRow.academicYearName,
    publicationRow.className,
    disclosure,
  );
  const token = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await repo.insertDownloadToken({
    schoolId: input.schoolId,
    publicationId: publication.id,
    snapshotVersionId: snapshotRow.version.id,
    publishedResultSnapshotId: snapshotRow.snapshot.id,
    tokenHash: token.hash,
    expiresAt,
    ipHash: meta.ipHash,
  });
  return {
    school: {
      name: publicationRow.schoolName,
      ...(disclosure.showSchoolLogo ? { logoUrl: publicationRow.logoKey ? `/api/v1/files/${publicationRow.logoKey}` : undefined } : {}),
    },
    result: payload.result,
    student: {
      fullName: snapshotRow.snapshot.studentName,
      rollNumber: snapshotRow.snapshot.rollNumber,
      dateOfBirth: snapshotRow.dateOfBirth,
      guardianName: snapshotRow.guardianName,
      address: snapshotRow.address,
    },
    downloadToken: token.token,
    downloadExpiresAt: expiresAt,
  };
}

export async function consumeDownloadToken(token: string, meta: RequestMeta) {
  const tokenHash = sha256Hex(token);
  const row = await repo.findDownloadToken(tokenHash);
  if (
    !row ||
    row.token.usedAt ||
    row.token.revokedAt ||
    row.token.expiresAt.getTime() <= Date.now() ||
    row.publication.status !== 'PUBLISHED' ||
    row.publication.staleSource ||
    row.version.status !== 'ACTIVE' ||
    row.publication.currentSnapshotVersionId !== row.version.id
  ) {
    throw downloadInvalid();
  }
  const now = new Date();
  const updated = await db
    .update(resultDownloadTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(resultDownloadTokens.id, row.token.id),
        sql`${resultDownloadTokens.usedAt} is null`,
        sql`${resultDownloadTokens.revokedAt} is null`,
        sql`${resultDownloadTokens.expiresAt} > ${now.toISOString()}`,
      ),
    )
    .returning({ id: resultDownloadTokens.id });
  if (updated.length === 0) throw downloadInvalid();

  const gradingSnapshot = row.version.gradingSnapshot as {
    overallBands?: Array<Record<string, unknown>>;
  } | null;
  const gradeBands = Array.isArray(gradingSnapshot?.overallBands)
    ? gradingSnapshot.overallBands
        .map((band) => ({
          grade: String(band.grade ?? ''),
          minPercentage: numberValue(band.minPercentage as number | string | null),
          maxPercentage: numberValue(band.maxPercentage as number | string | null),
        }))
        .filter((band) => band.grade.length > 0)
    : [];

  const pdf = buildResultPdf({
    schoolName: row.schoolName,
    schoolMotto: row.schoolMotto,
    branchName: row.schoolBranchName,
    trustName: row.trustName,
    affiliatedBoard: row.affiliatedBoard,
    registrationNumber: row.registrationNumber,
    udiseCode: row.udiseCode,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    district: row.district,
    block: row.block,
    state: row.state,
    postalCode: row.postalCode,
    country: row.country,
    phone: row.phone,
    email: row.email,
    website: row.website,
    reportType: row.publication.publicationType === 'OVERALL_CLASS' ? 'OVERALL' : 'EXAM',
    examinationName: row.examName ?? 'Overall Result',
    academicYearName: row.academicYearName,
    className: row.className,
    studentName: row.snapshot.studentName,
    rollNumber: row.snapshot.rollNumber,
    dateOfBirth: row.studentDateOfBirth,
    guardianName: row.studentGuardianName,
    address: row.studentAddress,
    subjects: (row.snapshot.subjectResults as Array<Record<string, unknown>>).map((subject) => ({
      name: String(subject.name ?? ''),
      fullMarks: numberValue(subject.fullMarks as number | string | null),
      obtained: subject.obtained === null ? null : numberValue(subject.obtained as number | string),
      grade: subject.grade === null || subject.grade === undefined ? null : String(subject.grade),
      outcome: String(subject.outcome ?? 'PRESENT'),
      includedInAggregate: subject.includedInAggregate === true,
      evaluations: Array.isArray(subject.evaluations)
        ? (subject.evaluations as Array<Record<string, unknown>>).map((evaluation) => ({
            type: String(evaluation.type ?? 'OTHER'),
            fullMarks: numberValue(evaluation.fullMarks as number | string | null),
            obtained:
              evaluation.obtained === null || evaluation.obtained === undefined
                ? null
                : numberValue(evaluation.obtained as number | string),
          }))
        : [],
    })),
    totalObtained: numberValue(row.snapshot.totalObtained),
    totalFull: numberValue(row.snapshot.totalFull),
    percentage: numberValue(row.snapshot.percentage),
    grade: row.snapshot.grade,
    resultStatus: row.snapshot.resultStatus,
    rank: row.snapshot.rank,
    publishedDate: row.publication.lastPublishedAt
      ? row.publication.lastPublishedAt.toISOString().slice(0, 10)
      : null,
    gradeBands,
    disclosure: row.disclosure,
    requestId: meta.requestId,
  });
  return {
    buffer: pdf,
    filename: `result-${row.snapshot.rollNumber.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`,
  };
}


