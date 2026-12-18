import { forbidden, validationError } from '../../shared/errors.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './marksheets.repository.js';

type SnapshotRow = Awaited<ReturnType<typeof repo.listSnapshotRows>>[number];
type Publication = NonNullable<Awaited<ReturnType<typeof repo.findActivePublication>>>;

function num(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Shape shared with the client marksheet builder; values come from the snapshot only. */
function previewFromSnapshot(
  publication: Publication,
  rows: SnapshotRow[],
  examId: string,
  classId: string,
  options: { examName?: string; policyVersion?: number } = {},
) {
  const studentRows = rows.map((row) => {
    const subjects = (row.subjectResults as Array<Record<string, unknown>>).map((subject) => ({
      subjectId: String(subject.subjectId ?? ''),
      name: String(subject.name ?? ''),
      fullMarks: num(subject.fullMarks),
      obtained: nullableNum(subject.obtained),
      percentage: nullableNum(subject.percentage),
      grade: subject.grade === null || subject.grade === undefined ? null : String(subject.grade),
      gradePoint: nullableNum(subject.gradePoint),
      outcome: String(subject.outcome ?? 'PASS') as 'PASS' | 'FAIL' | 'ABSENT' | 'EXEMPT',
      includedInAggregate: Boolean(subject.includedInAggregate),
      isOptional: Boolean(subject.isOptional),
      components: Array.isArray(subject.components)
        ? (subject.components as Array<Record<string, unknown>>).map((component) => ({
            id: String(component.id ?? ''),
            name: String(component.name ?? ''),
            type: String(component.type ?? 'OTHER'),
            maxMarks: num(component.maxMarks),
            obtained: nullableNum(component.obtained),
          }))
        : [],
      evaluations: Array.isArray(subject.evaluations)
        ? (subject.evaluations as Array<Record<string, unknown>>).map((evaluation) => ({
            type: String(evaluation.type ?? 'OTHER'),
            fullMarks: num(evaluation.fullMarks),
            obtained: nullableNum(evaluation.obtained),
          }))
        : [],
    }));
    return {
      studentId: row.studentId,
      studentName: row.studentName,
      rollNumber: row.rollNumber,
      status: 'COMPLETE' as const,
      missingSubjectIds: [] as string[],
      rank: row.rank === null ? null : Number(row.rank),
      rankTied: row.rankTied,
      result: {
        subjects,
        totalFull: num(row.totalFull),
        totalObtained: num(row.totalObtained),
        percentage: num(row.percentage),
        percentageRaw: num(row.percentageUnrounded),
        grade: row.grade,
        gradePoint: nullableNum(row.gradePoint),
        resultStatus: row.resultStatus as 'PASS' | 'FAIL',
        includedSubjects: row.includedSubjects,
        absentSubjects: row.absentSubjects,
        exemptedSubjects: row.exemptedSubjects,
        policyVersion: options.policyVersion ?? publication.version.version,
      },
    };
  });

  return {
    examId,
    ...(options.examName ? { examName: options.examName } : {}),
    classId,
    className: publication.className,
    policyVersion: options.policyVersion ?? publication.version.version,
    udiseCode: publication.udiseCode ?? null,
    rows: studentRows,
    summary: {
      students: studentRows.length,
      complete: studentRows.length,
      incomplete: 0,
    },
  };
}

async function printableData(
  auth: AuthContext,
  input: { examinationId: string | null; academicYearId: string | undefined; classId: string },
) {
  if (auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
  if (!input.academicYearId) throw validationError('Select an academic year to print marksheets.');
  const publication = await repo.findActivePublication(auth.user.schoolId, {
    academicYearId: input.academicYearId,
    classId: input.classId,
    examinationId: input.examinationId,
  });
  if (!publication) {
    return null;
  }
  const rows = await repo.listSnapshotRows(
    auth.user.schoolId,
    publication.version.id,
    input.classId,
  );
  return { publication, rows };
}

export async function getExamPrintableSheets(
  auth: AuthContext,
  input: { examinationId: string; academicYearId: string | undefined; classId: string },
) {
  if (!input.examinationId) throw validationError('Select an examination to print marksheets.');
  const data = await printableData(auth, { ...input, examinationId: input.examinationId });
  if (!data) {
    return {
      examId: input.examinationId,
      classId: input.classId,
      className: '',
      policyVersion: 0,
      udiseCode: auth.school.udiseCode ?? null,
      rows: [],
      summary: { students: 0, complete: 0, incomplete: 0 },
    };
  }
  return previewFromSnapshot(data.publication, data.rows, input.examinationId, input.classId);
}

/**
 * Overall sheets are assembled from two frozen sources: the OVERALL_CLASS
 * snapshot supplies the authoritative aggregate (rank, percentage, grade and
 * status), while its stored source snapshot references supply the exam-wise
 * rows printed as columns. No live marks and no exam-wide print route are used.
 */
export async function getOverallPrintableSheets(
  auth: AuthContext,
  input: { academicYearId: string | undefined; classId: string },
) {
  const data = await printableData(auth, { ...input, examinationId: null });
  if (!data || data.rows.length === 0) return [];

  const overall = previewFromSnapshot(data.publication, data.rows, 'OVERALL', input.classId, {
    examName: 'Overall (Annual)',
  });
  const references = data.publication.version.sourceSnapshotReferences ?? [];
  const exams = await Promise.all(
    references.map(async (reference) => {
      const examinationId =
        typeof reference.examinationId === 'string' ? reference.examinationId : '';
      const snapshotVersionId =
        typeof reference.snapshotVersionId === 'string' ? reference.snapshotVersionId : '';
      const examinationName =
        typeof reference.examinationName === 'string' ? reference.examinationName : '';
      const sourcePolicyVersion =
        typeof reference.version === 'number' ? reference.version : undefined;
      if (!examinationId || !snapshotVersionId) return null;
      const rows = await repo.listSnapshotRows(
        auth.user.schoolId,
        snapshotVersionId,
        input.classId,
      );
      if (rows.length === 0) return null;
      return previewFromSnapshot(data.publication, rows, examinationId, input.classId, {
        examName: examinationName || undefined,
        policyVersion: sourcePolicyVersion,
      });
    }),
  );

  return [overall, ...exams.filter((exam) => exam !== null)];
}
