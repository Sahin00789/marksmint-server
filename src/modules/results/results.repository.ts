import { and, asc, count, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type DbExecutor } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import { examWindow, examWindowDates } from '../../db/exam-window.js';
import {
  academicYears,
  assessmentComponents,
  classes,
  examClassConfigurations,
  examinations,
  examSubjectConfigurations,
  gradingSchemeBands,
  gradingSchemes,
  marksSheets,
  publishedResultSnapshots,
  resultDownloadTokens,
  resultPublications,
  resultSnapshotClassSummaries,
  resultSnapshotSubjectStatistics,
  resultSnapshotVersions,
  schoolSettings,
  schools,
  studentMarkComponents,
  studentMarks,
  students,
  subjects,
  users,
} from '../../db/schema/index.js';

const executorOrDefault = (executor?: DbExecutor): DbExecutor => executor ?? db;

/** The single ACTIVE year of each school (enforced by a partial unique index). */
const activeAcademicYear = alias(academicYears, 'active_academic_year');

export async function findAcademicYear(
  schoolId: string,
  academicYearId: string,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .select({ id: academicYears.id, name: academicYears.name, status: academicYears.status })
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.id, academicYearId)))
    .limit(1);
  return row ?? null;
}

export async function findClass(
  schoolId: string,
  classId: string,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .select({ id: classes.id, name: classes.name, level: classes.level, status: classes.status })
    .from(classes)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, classId)))
    .limit(1);
  return row ?? null;
}

export async function findExamScope(
  schoolId: string,
  examinationId: string,
  academicYearId: string,
  classId: string,
  executor?: DbExecutor,
) {
  const window = examWindow(executorOrDefault(executor));
  const examDates = examWindowDates(window, academicYears);
  const [row] = await executorOrDefault(executor)
    .select({
      examId: examinations.id,
      examName: examinations.name,
      examStatus: examinations.status,
      examStartDate: examDates.startDate,
      examEndDate: examDates.endDate,
      academicYearId: academicYears.id,
      academicYearName: academicYears.name,
      classId: classes.id,
      className: classes.name,
      classConfigId: examClassConfigurations.id,
    })
    .from(examinations)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examinations.schoolId),
        eq(examClassConfigurations.examinationId, examinations.id),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, examClassConfigurations.schoolId),
        eq(classes.id, examClassConfigurations.classId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, examinations.schoolId),
        eq(window.examinationId, examinations.id),
      ),
    )
    .where(
      and(
        eq(examinations.schoolId, schoolId),
        eq(examinations.id, examinationId),
        eq(examinations.academicYearId, academicYearId),
        eq(examClassConfigurations.classId, classId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Exam-level class scopes used when locking generates result snapshots. */
export async function listExamClassScopes(
  schoolId: string,
  examinationId: string,
  executor?: DbExecutor,
) {
  const dbx = executorOrDefault(executor);
  const [exam] = await dbx
    .select({ academicYearId: examinations.academicYearId })
    .from(examinations)
    .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, examinationId)))
    .limit(1);
  if (!exam) return null;
  const classRows = await dbx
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
        eq(examClassConfigurations.examinationId, examinationId),
      ),
    )
    .orderBy(asc(classes.level), asc(classes.name));
  return { academicYearId: exam.academicYearId, classes: classRows };
}

export async function listActiveSubjectRows(
  schoolId: string,
  examinationId: string,
  classId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select({
      config: examSubjectConfigurations,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      schemeName: gradingSchemes.name,
      className: classes.name,
      classConfigId: examClassConfigurations.id,
    })
    .from(examSubjectConfigurations)
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
        eq(examClassConfigurations.id, examSubjectConfigurations.examClassConfigurationId),
      ),
    )
    .innerJoin(
      subjects,
      and(
        eq(subjects.schoolId, examSubjectConfigurations.schoolId),
        eq(subjects.id, examSubjectConfigurations.subjectId),
      ),
    )
    .innerJoin(
      gradingSchemes,
      and(
        eq(gradingSchemes.schoolId, examSubjectConfigurations.schoolId),
        eq(gradingSchemes.id, examSubjectConfigurations.gradingSchemeId),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, examClassConfigurations.schoolId),
        eq(classes.id, examClassConfigurations.classId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
        eq(examClassConfigurations.classId, classId),
        eq(examSubjectConfigurations.status, 'ACTIVE'),
      ),
    )
    .orderBy(
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

export async function listComponents(
  schoolId: string,
  configIds: string[],
  executor?: DbExecutor,
) {
  if (configIds.length === 0) return [];
  return executorOrDefault(executor)
    .select()
    .from(assessmentComponents)
    .where(
      and(
        eq(assessmentComponents.schoolId, schoolId),
        inArray(assessmentComponents.examSubjectConfigurationId, configIds),
      ),
    )
    .orderBy(
      asc(assessmentComponents.examSubjectConfigurationId),
      asc(assessmentComponents.displayOrder),
      asc(assessmentComponents.name),
    );
}

export async function listSchemes(
  schoolId: string,
  schemeIds: string[],
  executor?: DbExecutor,
) {
  if (schemeIds.length === 0) return { schemes: [], bands: [] };
  const dbx = executorOrDefault(executor);
  const [schemes, bands] = await Promise.all([
    dbx
      .select()
      .from(gradingSchemes)
      .where(and(eq(gradingSchemes.schoolId, schoolId), inArray(gradingSchemes.id, schemeIds))),
    dbx
      .select()
      .from(gradingSchemeBands)
      .where(
        and(
          eq(gradingSchemeBands.schoolId, schoolId),
          inArray(gradingSchemeBands.gradingSchemeId, schemeIds),
        ),
      )
      .orderBy(asc(gradingSchemeBands.sortOrder), desc(gradingSchemeBands.minPercentage)),
  ]);
  return { schemes, bands };
}

export async function findDefaultGradingScheme(
  schoolId: string,
  executor?: DbExecutor,
) {
  const dbx = executorOrDefault(executor);
  const [scheme] = await dbx
    .select()
    .from(gradingSchemes)
    .where(
      and(
        eq(gradingSchemes.schoolId, schoolId),
        eq(gradingSchemes.isDefault, true),
        eq(gradingSchemes.status, 'ACTIVE'),
      ),
    )
    .limit(1);
  if (!scheme) return null;
  const bands = await dbx
    .select()
    .from(gradingSchemeBands)
    .where(
      and(
        eq(gradingSchemeBands.schoolId, schoolId),
        eq(gradingSchemeBands.gradingSchemeId, scheme.id),
      ),
    )
    .orderBy(asc(gradingSchemeBands.sortOrder), desc(gradingSchemeBands.minPercentage));
  return { scheme, bands };
}

export async function listMarksheetsForClass(
  schoolId: string,
  examinationId: string,
  classId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select({
      id: marksSheets.id,
      configId: marksSheets.examSubjectConfigurationId,
      assessmentComponentId: marksSheets.assessmentComponentId,
      status: marksSheets.status,
      version: marksSheets.version,
      updatedAt: marksSheets.updatedAt,
      subjectId: examSubjectConfigurations.subjectId,
      subjectName: subjects.name,
      className: classes.name,
      classId: examClassConfigurations.classId,
      teacherName: users.fullName,
    })
    .from(marksSheets)
    .innerJoin(
      examSubjectConfigurations,
      and(
        eq(examSubjectConfigurations.schoolId, marksSheets.schoolId),
        eq(examSubjectConfigurations.id, marksSheets.examSubjectConfigurationId),
      ),
    )
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
        eq(examClassConfigurations.id, examSubjectConfigurations.examClassConfigurationId),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, examClassConfigurations.schoolId),
        eq(classes.id, examClassConfigurations.classId),
      ),
    )
    .innerJoin(
      subjects,
      and(
        eq(subjects.schoolId, examSubjectConfigurations.schoolId),
        eq(subjects.id, examSubjectConfigurations.subjectId),
      ),
    )
    .leftJoin(
      users,
      and(
        eq(users.schoolId, examSubjectConfigurations.schoolId),
        eq(users.id, examSubjectConfigurations.assignedTeacherId),
      ),
    )
    .where(
      and(
        eq(marksSheets.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
        eq(examClassConfigurations.classId, classId),
      ),
    )
    .orderBy(
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

export async function listEligibleStudents(
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
  isOptional: boolean,
  executor?: DbExecutor,
) {
  const dbx = executorOrDefault(executor);
  const conditions: SQL[] = [
    eq(students.schoolId, schoolId),
    eq(students.academicYearId, academicYearId),
    eq(students.classId, classId),
    eq(students.status, 'ACTIVE'),
  ];
  if (isOptional) {
    conditions.push(
      sql`exists (
        select 1 from student_subject_registrations ssr
        where ssr.school_id = ${students.schoolId}
          and ssr.student_id = ${students.id}
          and ssr.academic_year_id = ${academicYearId}
          and ssr.class_id = ${classId}
          and ssr.subject_id = ${subjectId}
          and ssr.status = 'ACTIVE'
      )`,
    );
  }
  return dbx
    .select({
      studentId: students.id,
      rollNumber: students.rollNumber,
      fullName: students.fullName,
    })
    .from(students)
    .where(and(...conditions))
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));
}

export async function listMarksheetRows(
  schoolId: string,
  marksheetId: string,
  executor?: DbExecutor,
) {
  const dbx = executorOrDefault(executor);
  const rows = await dbx
    .select({
      mark: studentMarks,
      rollNumber: students.rollNumber,
      studentId: students.id,
      studentName: students.fullName,
    })
    .from(studentMarks)
    .innerJoin(
      students,
      and(
        eq(students.schoolId, studentMarks.schoolId),
        eq(students.id, studentMarks.studentId),
      ),
    )
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        eq(studentMarks.marksSheetId, marksheetId),
      ),
    )
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));

  const markIds = rows.map((row) => row.mark.id);
  const components =
    markIds.length === 0
      ? []
      : await dbx
          .select()
          .from(studentMarkComponents)
          .where(
            and(
              eq(studentMarkComponents.schoolId, schoolId),
              inArray(studentMarkComponents.studentMarkId, markIds),
            ),
          );
  return rows.map((row) => ({
    ...row,
    components: components.filter((component) => component.studentMarkId === row.mark.id),
  }));
}

export async function findPublicationByScope(
  schoolId: string,
  input: {
    publicationType: 'EXAM_CLASS' | 'OVERALL_CLASS';
    academicYearId: string;
    examinationId: string | null;
    classId?: string | null;
  },
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [
    eq(resultPublications.schoolId, schoolId),
    eq(resultPublications.publicationType, input.publicationType),
    eq(resultPublications.academicYearId, input.academicYearId),
  ];
  if (input.publicationType === 'OVERALL_CLASS' && input.classId) {
    conditions.push(eq(resultPublications.classId, input.classId));
  }
  if (input.publicationType === 'EXAM_CLASS') {
    conditions.push(eq(resultPublications.examinationId, input.examinationId!));
  } else {
    conditions.push(sql`${resultPublications.examinationId} is null`);
  }
  const [row] = await executorOrDefault(executor)
    .select()
    .from(resultPublications)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function findPublicationById(
  schoolId: string,
  publicationId: string,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .select({
      publication: resultPublications,
      schoolName: schools.name,
      schoolSlug: schools.slug,
      academicYearName: academicYears.name,
      className: classes.name,
      examName: examinations.name,
      examStatus: examinations.status,
    })
    .from(resultPublications)
    .innerJoin(
      schools,
      and(eq(schools.id, resultPublications.schoolId)),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .leftJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultPublications.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .where(
      and(
        eq(resultPublications.schoolId, schoolId),
        eq(resultPublications.id, publicationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listPublications(
  schoolId: string,
  filters: {
    academicYearId?: string;
    publicationType?: 'EXAM_CLASS' | 'OVERALL_CLASS';
    examinationId?: string;
    classId?: string;
    status?: 'UNPUBLISHED' | 'PUBLISHED';
    staleSource?: boolean;
  },
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [eq(resultPublications.schoolId, schoolId)];
  if (filters.academicYearId) conditions.push(eq(resultPublications.academicYearId, filters.academicYearId));
  if (filters.publicationType) conditions.push(eq(resultPublications.publicationType, filters.publicationType));
  if (filters.examinationId) conditions.push(eq(resultPublications.examinationId, filters.examinationId));
  // Only overall publications are scoped to a single class. Exam publications
  // cover every class of the examination and keep their class identity on the
  // snapshot rows, so filtering them by result_publications.class_id would hide
  // them (that column is null for exam-wide publications).
  if (filters.classId && filters.publicationType !== 'EXAM_CLASS') {
    conditions.push(eq(resultPublications.classId, filters.classId));
  }
  if (filters.status) conditions.push(eq(resultPublications.status, filters.status));
  if (filters.staleSource !== undefined) conditions.push(eq(resultPublications.staleSource, filters.staleSource));
  return executorOrDefault(executor)
    .select({
      publication: resultPublications,
      academicYearName: academicYears.name,
      className: classes.name,
      examName: examinations.name,
    })
    .from(resultPublications)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .leftJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultPublications.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .where(and(...conditions))
    .orderBy(desc(resultPublications.updatedAt));
}

export async function findSnapshotVersion(
  schoolId: string,
  publicationId: string,
  versionId: string,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .select()
    .from(resultSnapshotVersions)
    .where(
      and(
        eq(resultSnapshotVersions.schoolId, schoolId),
        eq(resultSnapshotVersions.publicationId, publicationId),
        eq(resultSnapshotVersions.id, versionId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findCurrentVersion(
  schoolId: string,
  publication: { currentSnapshotVersionId: string | null },
  executor?: DbExecutor,
) {
  if (!publication.currentSnapshotVersionId) return null;
  const [row] = await executorOrDefault(executor)
    .select()
    .from(resultSnapshotVersions)
    .where(
      and(
        eq(resultSnapshotVersions.schoolId, schoolId),
        eq(resultSnapshotVersions.id, publication.currentSnapshotVersionId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listVersions(
  schoolId: string,
  publicationId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select()
    .from(resultSnapshotVersions)
    .where(
      and(
        eq(resultSnapshotVersions.schoolId, schoolId),
        eq(resultSnapshotVersions.publicationId, publicationId),
      ),
    )
    .orderBy(desc(resultSnapshotVersions.version));
}

export async function listSnapshotRows(
  schoolId: string,
  snapshotVersionId: string,
  page: number,
  pageSize: number,
  executor?: DbExecutor,
) {
  const dbx = executorOrDefault(executor);
  const where = and(
    eq(publishedResultSnapshots.schoolId, schoolId),
    eq(publishedResultSnapshots.snapshotVersionId, snapshotVersionId),
  );
  const [rows, totals] = await Promise.all([
    dbx
      .select()
      .from(publishedResultSnapshots)
      .where(where)
      .orderBy(
        ...orderByRollNumber(publishedResultSnapshots.rollNumber, publishedResultSnapshots.studentName),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    dbx.select({ total: count() }).from(publishedResultSnapshots).where(where),
  ]);
  return { rows, total: Number(totals[0]?.total ?? 0) };
}

export async function listSnapshotRowsForExport(
  schoolId: string,
  snapshotVersionId: string,
  classId?: string,
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [
    eq(publishedResultSnapshots.schoolId, schoolId),
    eq(publishedResultSnapshots.snapshotVersionId, snapshotVersionId),
  ];
  // Exam publications span every class of the exam; callers that display one
  // class must filter the frozen rows explicitly.
  if (classId) conditions.push(eq(publishedResultSnapshots.classId, classId));
  return executorOrDefault(executor)
    .select({
      snapshot: publishedResultSnapshots,
      className: classes.name,
    })
    .from(publishedResultSnapshots)
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, publishedResultSnapshots.schoolId),
        eq(classes.id, publishedResultSnapshots.classId),
      ),
    )
    .where(and(...conditions))
    .orderBy(...orderByRollNumber(publishedResultSnapshots.rollNumber));
}

/** Stored ranks for a snapshot version; the only source of rank for live views. */
export async function listSnapshotRanks(
  schoolId: string,
  snapshotVersionId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select({
      studentId: publishedResultSnapshots.studentId,
      rank: publishedResultSnapshots.rank,
      rankTied: publishedResultSnapshots.rankTied,
    })
    .from(publishedResultSnapshots)
    .where(
      and(
        eq(publishedResultSnapshots.schoolId, schoolId),
        eq(publishedResultSnapshots.snapshotVersionId, snapshotVersionId),
      ),
    );
}

export async function listClassSummaries(
  schoolId: string,
  snapshotVersionId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select()
    .from(resultSnapshotClassSummaries)
    .where(
      and(
        eq(resultSnapshotClassSummaries.schoolId, schoolId),
        eq(resultSnapshotClassSummaries.snapshotVersionId, snapshotVersionId),
      ),
    )
    .orderBy(asc(resultSnapshotClassSummaries.classId));
}

export async function listSubjectStatistics(
  schoolId: string,
  snapshotVersionId: string,
  executor?: DbExecutor,
) {
  return executorOrDefault(executor)
    .select()
    .from(resultSnapshotSubjectStatistics)
    .where(
      and(
        eq(resultSnapshotSubjectStatistics.schoolId, schoolId),
        eq(resultSnapshotSubjectStatistics.snapshotVersionId, snapshotVersionId),
      ),
    )
    .orderBy(asc(resultSnapshotSubjectStatistics.subjectName));
}

export async function findPublicPublication(
  schoolId: string,
  input: {
    academicYearId: string;
    classId: string;
    resultType: 'EXAM' | 'OVERALL';
    examinationId: string | null;
  },
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [
    eq(resultPublications.schoolId, schoolId),
    eq(resultPublications.academicYearId, input.academicYearId),
    eq(resultPublications.publicationType, input.resultType === 'EXAM' ? 'EXAM_CLASS' : 'OVERALL_CLASS'),
    eq(resultPublications.status, 'PUBLISHED'),
    eq(schools.status, 'ACTIVE'),
    eq(schoolSettings.publicResultsEnabled, true),
    eq(resultSnapshotClassSummaries.classId, input.classId),
  ];
  if (input.resultType === 'EXAM') {
    conditions.push(eq(resultPublications.examinationId, input.examinationId!));
  } else {
    conditions.push(sql`${resultPublications.examinationId} is null`);
    conditions.push(eq(resultPublications.staleSource, false));
  }
  const [row] = await executorOrDefault(executor)
    .select({
      publication: resultPublications,
      schoolName: schools.name,
      schoolSlug: schools.slug,
      logoKey: schools.logoKey,
      academicYearName: academicYears.name,
      className: classes.name,
      examName: examinations.name,
      disclosure: schoolSettings.publicDisclosure,
    })
    .from(resultPublications)
    .innerJoin(schools, eq(schools.id, resultPublications.schoolId))
    .innerJoin(
      schoolSettings,
      eq(schoolSettings.schoolId, resultPublications.schoolId),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .innerJoin(
      resultSnapshotClassSummaries,
      and(
        eq(resultSnapshotClassSummaries.schoolId, resultPublications.schoolId),
        eq(
          resultSnapshotClassSummaries.snapshotVersionId,
          resultPublications.currentSnapshotVersionId,
        ),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultSnapshotClassSummaries.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function findPublicSnapshot(
  schoolId: string,
  publicationId: string,
  snapshotVersionId: string,
  classId: string,
  rollNumber: string,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .select({
      snapshot: publishedResultSnapshots,
      version: resultSnapshotVersions,
      dateOfBirth: students.dateOfBirth,
      guardianName: students.guardianName,
      address: students.address,
    })
    .from(publishedResultSnapshots)
    .innerJoin(
      resultSnapshotVersions,
      and(
        eq(resultSnapshotVersions.schoolId, publishedResultSnapshots.schoolId),
        eq(resultSnapshotVersions.id, publishedResultSnapshots.snapshotVersionId),
      ),
    )
    .innerJoin(
      students,
      and(
        eq(students.schoolId, publishedResultSnapshots.schoolId),
        eq(students.id, publishedResultSnapshots.studentId),
      ),
    )
    .where(
      and(
        eq(publishedResultSnapshots.schoolId, schoolId),
        eq(publishedResultSnapshots.publicationId, publicationId),
        eq(publishedResultSnapshots.snapshotVersionId, snapshotVersionId),
        eq(publishedResultSnapshots.classId, classId),
        eq(publishedResultSnapshots.rollNumber, rollNumber),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findSchoolSettings(schoolId: string, executor?: DbExecutor) {
  const [row] = await executorOrDefault(executor)
    .select({ disclosure: schoolSettings.publicDisclosure, enabled: schoolSettings.publicResultsEnabled })
    .from(schoolSettings)
    .where(eq(schoolSettings.schoolId, schoolId))
    .limit(1);
  return row ?? null;
}

export async function listPublicSchools(
  query: string | undefined,
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [eq(schools.status, 'ACTIVE')];
  if (query && query.trim()) {
    const pattern = `%${query.trim()}%`;
    conditions.push(
      or(sql`${schools.name} ilike ${pattern}`, sql`${schools.city} ilike ${pattern}`)!,
    );
  }
  return executorOrDefault(executor)
    .select({
      id: schools.id,
      name: schools.name,
      slug: schools.slug,
      motto: schools.motto,
      branchName: schools.branchName,
      logoDataUrl: schools.logoDataUrl,
      trustName: schools.trustName,
      affiliatedBoard: schools.affiliatedBoard,
      registrationNumber: schools.registrationNumber,
      udiseCode: schools.udiseCode,
      addressLine1: schools.addressLine1,
      addressLine2: schools.addressLine2,
      city: schools.city,
      district: schools.district,
      block: schools.block,
      state: schools.state,
      postalCode: schools.postalCode,
      country: schools.country,
      phone: schools.phone,
      email: schools.email,
      website: schools.website,
      createdAt: schools.createdAt,
      publicDisclosure: schoolSettings.publicDisclosure,
      activeAcademicYearId: activeAcademicYear.id,
      activeAcademicYearName: activeAcademicYear.name,
    })
    .from(schools)
    .innerJoin(schoolSettings, eq(schoolSettings.schoolId, schools.id))
    .leftJoin(
      activeAcademicYear,
      and(
        eq(activeAcademicYear.schoolId, schools.id),
        eq(activeAcademicYear.status, 'ACTIVE'),
      ),
    )
    .where(and(...conditions))
    .orderBy(asc(schools.name));
}

export async function listPublicDirectory(
  query: string | undefined,
  executor?: DbExecutor,
) {
  const conditions: SQL[] = [
    eq(resultPublications.status, 'PUBLISHED'),
    eq(schools.status, 'ACTIVE'),
    eq(schoolSettings.publicResultsEnabled, true),
    sql`(${resultPublications.publicationType} = 'EXAM_CLASS' or ${resultPublications.staleSource} = false)`,
  ];
  if (query && query.trim()) {
    const pattern = `%${query.trim()}%`;
    conditions.push(
      or(sql`${schools.name} ilike ${pattern}`, sql`${schools.city} ilike ${pattern}`)!,
    );
  }
  const window = examWindow(executorOrDefault(executor));
  const examDates = examWindowDates(window, academicYears);
  return executorOrDefault(executor)
    .select({
      schoolId: schools.id,
      schoolName: schools.name,
      schoolSlug: schools.slug,
      city: schools.city,
      logoKey: schools.logoKey,
      publicationType: resultPublications.publicationType,
      publicationId: resultPublications.id,
      academicYearId: resultPublications.academicYearId,
      academicYearName: academicYears.name,
      classId: resultSnapshotClassSummaries.classId,
      className: classes.name,
      examinationId: resultPublications.examinationId,
      examinationName: examinations.name,
      publishedAt: resultPublications.lastPublishedAt,
      hasPin: sql<boolean>`${resultPublications.accessPinHash} is not null`,
    })
    .from(resultPublications)
    .innerJoin(schools, eq(schools.id, resultPublications.schoolId))
    .innerJoin(schoolSettings, eq(schoolSettings.schoolId, resultPublications.schoolId))
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .innerJoin(
      resultSnapshotClassSummaries,
      and(
        eq(resultSnapshotClassSummaries.schoolId, resultPublications.schoolId),
        eq(
          resultSnapshotClassSummaries.snapshotVersionId,
          resultPublications.currentSnapshotVersionId,
        ),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultSnapshotClassSummaries.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, resultPublications.schoolId),
        eq(window.examinationId, resultPublications.examinationId),
      ),
    )
    .where(and(...conditions))
    .orderBy(
      asc(schools.name),
      asc(academicYears.name),
      asc(classes.level),
      asc(examinations.sequenceNumber),
      asc(examDates.startDate),
    );
}

export async function listPublicOptions(
  schoolId: string,
  executor?: DbExecutor,
) {
  const window = examWindow(executorOrDefault(executor));
  const examDates = examWindowDates(window, academicYears);
  return executorOrDefault(executor)
    .select({
      publication: resultPublications,
      academicYearName: academicYears.name,
      className: classes.name,
      classId: resultSnapshotClassSummaries.classId,
      classLevel: classes.level,
      examinationName: examinations.name,
    })
    .from(resultPublications)
    .innerJoin(schools, eq(schools.id, resultPublications.schoolId))
    .innerJoin(schoolSettings, eq(schoolSettings.schoolId, resultPublications.schoolId))
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .innerJoin(
      resultSnapshotClassSummaries,
      and(
        eq(resultSnapshotClassSummaries.schoolId, resultPublications.schoolId),
        eq(
          resultSnapshotClassSummaries.snapshotVersionId,
          resultPublications.currentSnapshotVersionId,
        ),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultSnapshotClassSummaries.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, resultPublications.schoolId),
        eq(window.examinationId, resultPublications.examinationId),
      ),
    )
    .where(
      and(
        eq(resultPublications.schoolId, schoolId),
        eq(resultPublications.status, 'PUBLISHED'),
        eq(schools.status, 'ACTIVE'),
        eq(schoolSettings.publicResultsEnabled, true),
        sql`(${resultPublications.publicationType} = 'EXAM_CLASS' or ${resultPublications.staleSource} = false)`,
      ),
    )
    .orderBy(
      asc(academicYears.name),
      asc(resultPublications.publicationType),
      asc(classes.level),
      asc(examinations.sequenceNumber),
      asc(examDates.startDate),
    );
}

export async function findSchoolForOptions(schoolId: string, executor?: DbExecutor) {
  const [row] = await executorOrDefault(executor)
    .select({ id: schools.id, name: schools.name, slug: schools.slug, logoKey: schools.logoKey })
    .from(schools)
    .where(
      and(
        eq(schools.id, schoolId),
        eq(schools.status, 'ACTIVE'),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertDownloadToken(
  values: typeof resultDownloadTokens.$inferInsert,
  executor?: DbExecutor,
) {
  const [row] = await executorOrDefault(executor)
    .insert(resultDownloadTokens)
    .values(values)
    .returning();
  return row!;
}

export async function findDownloadToken(tokenHash: string, executor?: DbExecutor) {
  const [row] = await executorOrDefault(executor)
    .select({
      token: resultDownloadTokens,
      publication: resultPublications,
      version: resultSnapshotVersions,
      snapshot: publishedResultSnapshots,
      schoolName: schools.name,
      schoolSlug: schools.slug,
      schoolMotto: schools.motto,
      schoolBranchName: schools.branchName,
      trustName: schools.trustName,
      affiliatedBoard: schools.affiliatedBoard,
      registrationNumber: schools.registrationNumber,
      udiseCode: schools.udiseCode,
      addressLine1: schools.addressLine1,
      addressLine2: schools.addressLine2,
      city: schools.city,
      district: schools.district,
      block: schools.block,
      state: schools.state,
      postalCode: schools.postalCode,
      country: schools.country,
      phone: schools.phone,
      email: schools.email,
      website: schools.website,
      studentDateOfBirth: students.dateOfBirth,
      studentGuardianName: students.guardianName,
      studentAddress: students.address,
      academicYearName: academicYears.name,
      className: classes.name,
      examName: examinations.name,
      disclosure: schoolSettings.publicDisclosure,
    })
    .from(resultDownloadTokens)
    .innerJoin(
      resultPublications,
      and(
        eq(resultPublications.schoolId, resultDownloadTokens.schoolId),
        eq(resultPublications.id, resultDownloadTokens.publicationId),
      ),
    )
    .innerJoin(
      resultSnapshotVersions,
      and(
        eq(resultSnapshotVersions.schoolId, resultDownloadTokens.schoolId),
        eq(resultSnapshotVersions.id, resultDownloadTokens.snapshotVersionId),
      ),
    )
    .innerJoin(
      publishedResultSnapshots,
      and(
        eq(publishedResultSnapshots.schoolId, resultDownloadTokens.schoolId),
        eq(publishedResultSnapshots.id, resultDownloadTokens.publishedResultSnapshotId),
      ),
    )
    .innerJoin(schools, eq(schools.id, resultDownloadTokens.schoolId))
    .innerJoin(schoolSettings, eq(schoolSettings.schoolId, resultDownloadTokens.schoolId))
    .leftJoin(
      students,
      and(
        eq(students.schoolId, resultDownloadTokens.schoolId),
        eq(students.id, publishedResultSnapshots.studentId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, resultPublications.schoolId),
        eq(classes.id, resultPublications.classId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .where(eq(resultDownloadTokens.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}
