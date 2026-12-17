import { and, asc, desc, eq, exists, inArray, notExists, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import { examWindow, examWindowDates } from '../../db/exam-window.js';
import {
  academicYears,
  assessmentComponents,
  classes,
  classSubjects,
  examClassConfigurations,
  examEvaluations,
  examinations,
  examSubjectConfigurations,
  examTeacherAssignments,
  gradingSchemeBands,
  gradingSchemes,
  marksSheets,
  studentMarkComponentDrafts,
  studentMarkComponents,
  studentMarkDrafts,
  studentMarks,
  studentSubjectRegistrations,
  students,
  subjects,
  teacherSubjectAssignments,
  users,
} from '../../db/schema/index.js';

export async function listExaminations(
  schoolId: string,
  filters: {
    academicYearId?: string;
    classId?: string;
    status?: 'UNLOCKED' | 'LOCKED';
    q?: string;
  },
  teacherId?: string,
) {
  const conditions: SQL[] = [eq(examinations.schoolId, schoolId)];
  if (filters.academicYearId) conditions.push(eq(examinations.academicYearId, filters.academicYearId));
  if (filters.status) conditions.push(eq(examinations.status, filters.status));
  if (filters.q) conditions.push(sql`${examinations.name} ilike ${`%${filters.q}%`}`);
  if (filters.classId) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(examClassConfigurations)
          .where(
            and(
              eq(examClassConfigurations.schoolId, schoolId),
              eq(examClassConfigurations.examinationId, examinations.id),
              eq(examClassConfigurations.classId, filters.classId),
            ),
          ),
      ),
    );
  }
  if (teacherId) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(examClassConfigurations)
          .innerJoin(
            examSubjectConfigurations,
            and(
              eq(examSubjectConfigurations.schoolId, examClassConfigurations.schoolId),
              eq(examSubjectConfigurations.examClassConfigurationId, examClassConfigurations.id),
            ),
          )
          .innerJoin(
            teacherSubjectAssignments,
            and(
              eq(teacherSubjectAssignments.schoolId, examSubjectConfigurations.schoolId),
              eq(teacherSubjectAssignments.academicYearId, examinations.academicYearId),
              eq(teacherSubjectAssignments.classId, examClassConfigurations.classId),
              eq(teacherSubjectAssignments.subjectId, examSubjectConfigurations.subjectId),
              eq(teacherSubjectAssignments.teacherId, teacherId),
              eq(teacherSubjectAssignments.isActive, true),
            ),
          )
          .where(
            and(
              eq(examClassConfigurations.examinationId, examinations.id),
              or(
                eq(examSubjectConfigurations.assignedTeacherId, teacherId),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(examTeacherAssignments)
                    .where(
                      and(
                        eq(examTeacherAssignments.schoolId, examSubjectConfigurations.schoolId),
                        eq(
                          examTeacherAssignments.examSubjectConfigurationId,
                          examSubjectConfigurations.id,
                        ),
                        eq(examTeacherAssignments.teacherId, teacherId),
                      ),
                    ),
                ),
              ),
            ),
          ),
      ),
    );
  }

  const window = examWindow();
  const examDates = examWindowDates(window, academicYears);
  const rows = await db
    .select({
      exam: examinations,
      academicYearName: academicYears.name,
      examStartDate: examDates.startDate,
      examEndDate: examDates.endDate,
    })
    .from(examinations)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, examinations.schoolId),
        eq(window.examinationId, examinations.id),
      ),
    )
    .where(and(...conditions))
    .orderBy(
      asc(examinations.sequenceNumber),
      desc(examDates.startDate),
      asc(examinations.name),
    );

  return rows;
}

export async function findExamBySequenceNumber(
  schoolId: string,
  academicYearId: string,
  sequenceNumber: number,
  excludeExamId?: string,
) {
  const conditions = [
    eq(examinations.schoolId, schoolId),
    eq(examinations.academicYearId, academicYearId),
    eq(examinations.sequenceNumber, sequenceNumber),
  ];
  if (excludeExamId) conditions.push(sql`${examinations.id} <> ${excludeExamId}`);
  const [row] = await db
    .select({ id: examinations.id })
    .from(examinations)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function findExamination(schoolId: string, id: string) {
  const window = examWindow();
  const examDates = examWindowDates(window, academicYears);
  const [row] = await db
    .select({
      exam: examinations,
      academicYearName: academicYears.name,
      academicYearStatus: academicYears.status,
      examStartDate: examDates.startDate,
      examEndDate: examDates.endDate,
    })
    .from(examinations)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, examinations.schoolId),
        eq(window.examinationId, examinations.id),
      ),
    )
    .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, id)))
    .limit(1);
  return row ?? null;
}

export async function listExamEvaluations(schoolId: string, examinationId: string) {
  return db
    .select()
    .from(examEvaluations)
    .where(
      and(
        eq(examEvaluations.schoolId, schoolId),
        eq(examEvaluations.examinationId, examinationId),
      ),
    )
    .orderBy(asc(examEvaluations.evaluationType));
}

export async function listExamEvaluationsForExams(schoolId: string, examinationIds: string[]) {
  if (examinationIds.length === 0) return [];
  return db
    .select()
    .from(examEvaluations)
    .where(
      and(
        eq(examEvaluations.schoolId, schoolId),
        inArray(examEvaluations.examinationId, examinationIds),
      ),
    )
    .orderBy(asc(examEvaluations.examinationId), asc(examEvaluations.evaluationType));
}

export async function listClassConfigs(schoolId: string, examinationId: string) {
  return db
    .select({
      id: examClassConfigurations.id,
      classId: examClassConfigurations.classId,
      className: classes.name,
      classLevel: classes.level,
      createdAt: examClassConfigurations.createdAt,
    })
    .from(examClassConfigurations)
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .where(
      and(
        eq(examClassConfigurations.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
      ),
    )
    .orderBy(asc(classes.level), asc(classes.name));
}

export async function listClassConfigsForExams(schoolId: string, examinationIds: string[]) {
  if (examinationIds.length === 0) return [];
  return db
    .select({
      examId: examClassConfigurations.examinationId,
      id: examClassConfigurations.id,
      classId: examClassConfigurations.classId,
      className: classes.name,
      classLevel: classes.level,
      createdAt: examClassConfigurations.createdAt,
    })
    .from(examClassConfigurations)
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .where(
      and(
        eq(examClassConfigurations.schoolId, schoolId),
        inArray(examClassConfigurations.examinationId, examinationIds),
      ),
    )
    .orderBy(asc(examClassConfigurations.examinationId), asc(classes.level), asc(classes.name));
}

export async function findClassConfig(schoolId: string, id: string) {
  const [row] = await db
    .select({
      id: examClassConfigurations.id,
      schoolId: examClassConfigurations.schoolId,
      examinationId: examClassConfigurations.examinationId,
      classId: examClassConfigurations.classId,
      className: classes.name,
      examStatus: examinations.status,
      academicYearId: examinations.academicYearId,
      academicYearStartDate: academicYears.startDate,
      academicYearEndDate: academicYears.endDate,
    })
    .from(examClassConfigurations)
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .where(and(eq(examClassConfigurations.schoolId, schoolId), eq(examClassConfigurations.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findClassConfigsByIds(schoolId: string, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({
      id: examClassConfigurations.id,
      schoolId: examClassConfigurations.schoolId,
      examinationId: examClassConfigurations.examinationId,
      classId: examClassConfigurations.classId,
      className: classes.name,
      examStatus: examinations.status,
      academicYearId: examinations.academicYearId,
      academicYearStartDate: academicYears.startDate,
      academicYearEndDate: academicYears.endDate,
    })
    .from(examClassConfigurations)
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, examClassConfigurations.schoolId),
        eq(classes.id, examClassConfigurations.classId),
      ),
    )
    .where(and(eq(examClassConfigurations.schoolId, schoolId), inArray(examClassConfigurations.id, ids)));
}

export async function listSubjectConfigs(schoolId: string, examinationId: string) {
  return db
    .select({
      config: examSubjectConfigurations,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      className: classes.name,
      classId: examClassConfigurations.classId,
      teacherName: users.fullName,
      gradingSchemeName: gradingSchemes.name,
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
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .leftJoin(
      users,
      and(eq(users.schoolId, examSubjectConfigurations.schoolId), eq(users.id, examSubjectConfigurations.assignedTeacherId)),
    )
    .innerJoin(
      gradingSchemes,
      and(
        eq(gradingSchemes.schoolId, examSubjectConfigurations.schoolId),
        eq(gradingSchemes.id, examSubjectConfigurations.gradingSchemeId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
      ),
    )
    .orderBy(
      asc(classes.level),
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

export async function listSubjectConfigsForExams(schoolId: string, examinationIds: string[]) {
  if (examinationIds.length === 0) return [];
  return db
    .select({
      examId: examClassConfigurations.examinationId,
      config: examSubjectConfigurations,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      className: classes.name,
      classId: examClassConfigurations.classId,
      teacherName: users.fullName,
      gradingSchemeName: gradingSchemes.name,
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
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .leftJoin(
      users,
      and(eq(users.schoolId, examSubjectConfigurations.schoolId), eq(users.id, examSubjectConfigurations.assignedTeacherId)),
    )
    .innerJoin(
      gradingSchemes,
      and(
        eq(gradingSchemes.schoolId, examSubjectConfigurations.schoolId),
        eq(gradingSchemes.id, examSubjectConfigurations.gradingSchemeId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        inArray(examClassConfigurations.examinationId, examinationIds),
      ),
    )
    .orderBy(
      asc(examClassConfigurations.examinationId),
      asc(classes.level),
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

export async function findSubjectConfig(schoolId: string, id: string) {
  const [row] = await db
    .select({
      config: examSubjectConfigurations,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      classConfigId: examClassConfigurations.id,
      classId: examClassConfigurations.classId,
      className: classes.name,
      examId: examinations.id,
      examName: examinations.name,
      examStatus: examinations.status,
      academicYearId: examinations.academicYearId,
      academicYearStartDate: academicYears.startDate,
      academicYearEndDate: academicYears.endDate,
      gradeSchemeName: gradingSchemes.name,
      teacherName: users.fullName,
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
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .innerJoin(
      gradingSchemes,
      and(
        eq(gradingSchemes.schoolId, examSubjectConfigurations.schoolId),
        eq(gradingSchemes.id, examSubjectConfigurations.gradingSchemeId),
      ),
    )
    .leftJoin(
      users,
      and(eq(users.schoolId, examSubjectConfigurations.schoolId), eq(users.id, examSubjectConfigurations.assignedTeacherId)),
    )
    .where(and(eq(examSubjectConfigurations.schoolId, schoolId), eq(examSubjectConfigurations.id, id)))
    .limit(1);
  return row ?? null;
}

export async function listComponents(schoolId: string, configIds: string[]) {
  if (configIds.length === 0) return [];
  return db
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

export async function listExamTeacherAssignments(schoolId: string, configIds: string[]) {
  if (configIds.length === 0) return [];
  return db
    .select({
      id: examTeacherAssignments.id,
      examSubjectConfigurationId: examTeacherAssignments.examSubjectConfigurationId,
      teacherId: examTeacherAssignments.teacherId,
      teacherName: users.fullName,
      teacherEmail: users.email,
      createdAt: examTeacherAssignments.createdAt,
    })
    .from(examTeacherAssignments)
    .innerJoin(
      users,
      and(eq(users.schoolId, examTeacherAssignments.schoolId), eq(users.id, examTeacherAssignments.teacherId)),
    )
    .where(
      and(
        eq(examTeacherAssignments.schoolId, schoolId),
        inArray(examTeacherAssignments.examSubjectConfigurationId, configIds),
      ),
    )
    .orderBy(asc(users.fullName));
}

export async function listMarksheetsForExam(schoolId: string, examinationId: string) {
  return db
    .select({
      marksheet: marksSheets,
      classId: examClassConfigurations.classId,
      className: classes.name,
      subjectId: examSubjectConfigurations.subjectId,
      subjectName: subjects.name,
      configStatus: examSubjectConfigurations.status,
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
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .where(
      and(
        eq(marksSheets.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
      ),
    )
    .orderBy(
      asc(classes.level),
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

export async function listMarksheetsForExams(schoolId: string, examinationIds: string[]) {
  if (examinationIds.length === 0) return [];
  return db
    .select({
      examId: examClassConfigurations.examinationId,
      marksheet: marksSheets,
      classId: examClassConfigurations.classId,
      className: classes.name,
      subjectId: examSubjectConfigurations.subjectId,
      subjectName: subjects.name,
      configStatus: examSubjectConfigurations.status,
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
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .where(
      and(
        eq(marksSheets.schoolId, schoolId),
        inArray(examClassConfigurations.examinationId, examinationIds),
      ),
    )
    .orderBy(
      asc(examClassConfigurations.examinationId),
      asc(classes.level),
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
    );
}

/** Narrows draft rows to the draft owner relevant to each marksheet. */
function draftOwnerCondition(ownerBySheet?: Map<string, string>): SQL | undefined {
  if (!ownerBySheet || ownerBySheet.size === 0) return undefined;
  return or(
    ...[...ownerBySheet].map(([marksheetId, ownerUserId]) =>
      and(
        eq(studentMarkDrafts.marksSheetId, marksheetId),
        eq(studentMarkDrafts.ownerUserId, ownerUserId),
      ),
    ),
  );
}

export async function listMarksheetStatusCounts(
  schoolId: string,
  marksheetIds: string[],
  ownerBySheet?: Map<string, string>,
) {
  if (marksheetIds.length === 0) return [];
  const [acceptedCounts, draftRows] = await Promise.all([
    db
      .select({
        marksheetId: studentMarks.marksSheetId,
        status: studentMarks.status,
        count: sql<number>`count(*)::int`,
      })
      .from(studentMarks)
      .where(
        and(
          eq(studentMarks.schoolId, schoolId),
          inArray(studentMarks.marksSheetId, marksheetIds),
        ),
      )
      .groupBy(studentMarks.marksSheetId, studentMarks.status),
    db
      .select({
        marksheetId: studentMarkDrafts.marksSheetId,
        studentId: studentMarkDrafts.studentId,
        status: studentMarkDrafts.status,
      })
      .from(studentMarkDrafts)
      .where(
        and(
          eq(studentMarkDrafts.schoolId, schoolId),
          inArray(studentMarkDrafts.marksSheetId, marksheetIds),
          draftOwnerCondition(ownerBySheet),
        ),
      ),
  ]);
  if (draftRows.length === 0) return acceptedCounts;

  // A draft row supersedes the accepted row for the same student. Fetch only
  // the accepted rows that a draft can replace, then adjust the small grouped
  // counts instead of streaming every student row to the application.
  const draftByStudent = new Map<string, (typeof draftRows)[number]>();
  for (const draft of draftRows) {
    draftByStudent.set(`${draft.marksheetId}:${draft.studentId}`, draft);
  }
  const draftSheetIds = [...new Set(draftRows.map((draft) => draft.marksheetId))];
  const acceptedForDrafts = await db
    .select({
      marksheetId: studentMarks.marksSheetId,
      studentId: studentMarks.studentId,
      status: studentMarks.status,
    })
    .from(studentMarks)
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        inArray(studentMarks.marksSheetId, draftSheetIds),
      ),
    );
  const acceptedByStudent = new Map(
    acceptedForDrafts.map((row) => [`${row.marksheetId}:${row.studentId}`, row]),
  );

  const counts = new Map<string, { marksheetId: string; status: string; count: number }>();
  for (const row of acceptedCounts) {
    counts.set(`${row.marksheetId}:${row.status}`, {
      marksheetId: row.marksheetId,
      status: row.status,
      count: row.count,
    });
  }
  const adjust = (marksheetId: string, status: string, delta: number) => {
    const key = `${marksheetId}:${status}`;
    const current = counts.get(key);
    if (!current) {
      if (delta > 0) counts.set(key, { marksheetId, status, count: delta });
      return;
    }
    current.count += delta;
    if (current.count <= 0) counts.delete(key);
  };
  for (const draft of draftByStudent.values()) {
    const accepted = acceptedByStudent.get(`${draft.marksheetId}:${draft.studentId}`);
    if (accepted) adjust(accepted.marksheetId, accepted.status, -1);
    adjust(draft.marksheetId, draft.status, 1);
  }
  return [...counts.values()];
}

function resolveLegacyComponentStatus(status: string, obtainedMarks: string | null): string {
  if (status !== 'NOT_ENTERED') return status;
  const hasMark = obtainedMarks !== null && obtainedMarks.trim() !== '' && !Number.isNaN(Number(obtainedMarks));
  return hasMark ? 'PRESENT' : 'NOT_ENTERED';
}

/** Per-evaluation counts from legacy marks/drafts, with drafts superseding accepted rows. */
export async function listMarksheetComponentStatusCounts(
  schoolId: string,
  marksheetIds: string[],
  ownerBySheet?: Map<string, string>,
) {
  return (await listMarksheetProgressCounts(schoolId, marksheetIds, ownerBySheet)).componentCounts;
}

/** Combined status and per-evaluation component counts. Fetches accepted and draft sources in parallel (4 queries). */
export async function listMarksheetProgressCounts(
  schoolId: string,
  marksheetIds: string[],
  ownerBySheet?: Map<string, string>,
) {
  if (marksheetIds.length === 0) return { statusCounts: [], componentCounts: [] };

  const ownerCond = draftOwnerCondition(ownerBySheet);
  const [acceptedRows, draftRows, acceptedComponents, draftComponents] = await Promise.all([
    db
      .select({
        marksheetId: studentMarks.marksSheetId,
        studentId: studentMarks.studentId,
        status: studentMarks.status,
      })
      .from(studentMarks)
      .where(and(eq(studentMarks.schoolId, schoolId), inArray(studentMarks.marksSheetId, marksheetIds))),
    db
      .select({
        marksheetId: studentMarkDrafts.marksSheetId,
        studentId: studentMarkDrafts.studentId,
        status: studentMarkDrafts.status,
      })
      .from(studentMarkDrafts)
      .where(
        and(
          eq(studentMarkDrafts.schoolId, schoolId),
          inArray(studentMarkDrafts.marksSheetId, marksheetIds),
          ownerCond,
        ),
      ),
    db
      .select({
        marksheetId: studentMarks.marksSheetId,
        studentId: studentMarks.studentId,
        componentId: studentMarkComponents.assessmentComponentId,
        status: studentMarkComponents.status,
        obtainedMarks: studentMarkComponents.obtainedMarks,
      })
      .from(studentMarkComponents)
      .innerJoin(
        studentMarks,
        and(
          eq(studentMarkComponents.schoolId, studentMarks.schoolId),
          eq(studentMarkComponents.studentMarkId, studentMarks.id),
        ),
      )
      .where(
        and(eq(studentMarkComponents.schoolId, schoolId), inArray(studentMarks.marksSheetId, marksheetIds)),
      ),
    db
      .select({
        marksheetId: studentMarkDrafts.marksSheetId,
        studentId: studentMarkDrafts.studentId,
        componentId: studentMarkComponentDrafts.assessmentComponentId,
        status: studentMarkComponentDrafts.status,
        obtainedMarks: studentMarkComponentDrafts.obtainedMarks,
      })
      .from(studentMarkComponentDrafts)
      .innerJoin(
        studentMarkDrafts,
        and(
          eq(studentMarkComponentDrafts.schoolId, studentMarkDrafts.schoolId),
          eq(studentMarkComponentDrafts.studentMarkId, studentMarkDrafts.id),
        ),
      )
      .where(
        and(
          eq(studentMarkComponentDrafts.schoolId, schoolId),
          inArray(studentMarkDrafts.marksSheetId, marksheetIds),
          ownerCond,
        ),
      ),
  ]);

  const statusByStudent = new Map<string, { marksheetId: string; status: string }>();
  for (const row of acceptedRows) {
    statusByStudent.set(`${row.marksheetId}:${row.studentId}`, {
      marksheetId: row.marksheetId,
      status: row.status,
    });
  }
  for (const row of draftRows) {
    statusByStudent.set(`${row.marksheetId}:${row.studentId}`, {
      marksheetId: row.marksheetId,
      status: row.status,
    });
  }
  const statusCountsMap = new Map<string, { marksheetId: string; status: string; count: number }>();
  for (const row of statusByStudent.values()) {
    const key = `${row.marksheetId}:${row.status}`;
    const current = statusCountsMap.get(key) ?? { marksheetId: row.marksheetId, status: row.status, count: 0 };
    current.count += 1;
    statusCountsMap.set(key, current);
  }

  const statusByStudentComponent = new Map<
    string,
    { marksheetId: string; componentId: string; status: string }
  >();
  for (const row of acceptedComponents) {
    statusByStudentComponent.set(`${row.marksheetId}:${row.studentId}:${row.componentId}`, {
      marksheetId: row.marksheetId,
      componentId: row.componentId,
      status: resolveLegacyComponentStatus(row.status, row.obtainedMarks),
    });
  }
  for (const row of draftComponents) {
    statusByStudentComponent.set(`${row.marksheetId}:${row.studentId}:${row.componentId}`, {
      marksheetId: row.marksheetId,
      componentId: row.componentId,
      status: resolveLegacyComponentStatus(row.status, row.obtainedMarks),
    });
  }
  const componentCountsMap = new Map<string, { marksheetId: string; componentId: string; status: string; count: number }>();
  for (const row of statusByStudentComponent.values()) {
    const key = `${row.marksheetId}:${row.componentId}:${row.status}`;
    const current = componentCountsMap.get(key) ?? {
      marksheetId: row.marksheetId,
      componentId: row.componentId,
      status: row.status,
      count: 0,
    };
    current.count += 1;
    componentCountsMap.set(key, current);
  }

  return {
    statusCounts: [...statusCountsMap.values()],
    componentCounts: [...componentCountsMap.values()],
  };
}

export async function listSubjectCandidates(
  schoolId: string,
  academicYearId: string,
  classId: string,
) {
  return db
    .select({
      id: classSubjects.id,
      subjectId: classSubjects.subjectId,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      isOptional: classSubjects.isOptional,
      countInAggregate: classSubjects.countInAggregate,
      displayOrder: classSubjects.displayOrder,
    })
    .from(classSubjects)
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, classSubjects.schoolId), eq(subjects.id, classSubjects.subjectId)),
    )
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.academicYearId, academicYearId),
        eq(classSubjects.classId, classId),
      ),
    )
    .orderBy(asc(classSubjects.displayOrder), asc(subjects.name));
}

export async function findAvailableClass(
  schoolId: string,
  academicYearId: string,
  classId: string,
) {
  const [row] = await db
    .select({ id: classes.id, name: classes.name, status: classes.status })
    .from(classes)
    .where(
      and(
        eq(classes.schoolId, schoolId),
        eq(classes.id, classId),
      ),
    )
    .limit(1);
  if (!row) return null;
  const [subjectsCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(classSubjects)
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.academicYearId, academicYearId),
        eq(classSubjects.classId, classId),
      ),
    );
  return { ...row, subjectCount: subjectsCount?.count ?? 0 };
}

export async function findAvailableClassesByIds(
  schoolId: string,
  academicYearId: string,
  classIds: string[],
) {
  if (classIds.length === 0) return [];
  const [rows, counts] = await Promise.all([
    db
      .select({ id: classes.id, name: classes.name, status: classes.status })
      .from(classes)
      .where(and(eq(classes.schoolId, schoolId), inArray(classes.id, classIds))),
    db
      .select({ classId: classSubjects.classId, count: sql<number>`count(*)::int` })
      .from(classSubjects)
      .where(
        and(
          eq(classSubjects.schoolId, schoolId),
          eq(classSubjects.academicYearId, academicYearId),
          inArray(classSubjects.classId, classIds),
        ),
      )
      .groupBy(classSubjects.classId),
  ]);
  const countByClass = new Map(counts.map((row) => [row.classId, row.count]));
  return rows.map((row) => ({ ...row, subjectCount: countByClass.get(row.id) ?? 0 }));
}

export async function findTeacher(schoolId: string, teacherId: string) {
  const [row] = await db
    .select({ id: users.id, fullName: users.fullName, role: users.role, status: users.status })
    .from(users)
    .where(and(eq(users.schoolId, schoolId), eq(users.id, teacherId)))
    .limit(1);
  return row ?? null;
}

export async function hasActiveSubjectAssignment(
  schoolId: string,
  academicYearId: string,
  teacherId: string,
  classId: string,
  subjectId: string,
) {
  const [row] = await db
    .select({ id: teacherSubjectAssignments.id })
    .from(teacherSubjectAssignments)
    .where(
      and(
        eq(teacherSubjectAssignments.schoolId, schoolId),
        eq(teacherSubjectAssignments.academicYearId, academicYearId),
        eq(teacherSubjectAssignments.teacherId, teacherId),
        eq(teacherSubjectAssignments.classId, classId),
        eq(teacherSubjectAssignments.subjectId, subjectId),
        eq(teacherSubjectAssignments.isActive, true),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function findGradingScheme(schoolId: string, id: string) {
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
      and(eq(gradingSchemeBands.schoolId, schoolId), eq(gradingSchemeBands.gradingSchemeId, id)),
    )
    .orderBy(asc(gradingSchemeBands.sortOrder));
  return { ...scheme, bands };
}

export async function hasEnteredMarksForExam(schoolId: string, examinationId: string) {
  const [row] = await db
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarks.schoolId), eq(marksSheets.id, studentMarks.marksSheetId)),
    )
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
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
        sql`${studentMarks.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  if (row) return true;
  const [draftRow] = await db
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarkDrafts.schoolId), eq(marksSheets.id, studentMarkDrafts.marksSheetId)),
    )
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
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
        sql`${studentMarkDrafts.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  return Boolean(draftRow);
}

export async function hasEnteredMarksForConfig(schoolId: string, configId: string) {
  const [row] = await db
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarks.schoolId), eq(marksSheets.id, studentMarks.marksSheetId)),
    )
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        eq(marksSheets.examSubjectConfigurationId, configId),
        sql`${studentMarks.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  if (row) return true;
  const [draftRow] = await db
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarkDrafts.schoolId), eq(marksSheets.id, studentMarkDrafts.marksSheetId)),
    )
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(marksSheets.examSubjectConfigurationId, configId),
        sql`${studentMarkDrafts.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  return Boolean(draftRow);
}

export async function hasEnteredMarksForConfigs(schoolId: string, configIds: string[]) {
  if (configIds.length === 0) return false;
  const [row] = await db
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarks.schoolId), eq(marksSheets.id, studentMarks.marksSheetId)),
    )
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        inArray(marksSheets.examSubjectConfigurationId, configIds),
        sql`${studentMarks.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  if (row) return true;
  const [draftRow] = await db
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarkDrafts.schoolId), eq(marksSheets.id, studentMarkDrafts.marksSheetId)),
    )
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        inArray(marksSheets.examSubjectConfigurationId, configIds),
        sql`${studentMarkDrafts.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  return Boolean(draftRow);
}

export async function hasEnteredMarksForClassConfig(schoolId: string, classConfigId: string) {
  const [row] = await db
    .select({ id: studentMarks.id })
    .from(studentMarks)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarks.schoolId), eq(marksSheets.id, studentMarks.marksSheetId)),
    )
    .innerJoin(
      examSubjectConfigurations,
      and(
        eq(examSubjectConfigurations.schoolId, marksSheets.schoolId),
        eq(examSubjectConfigurations.id, marksSheets.examSubjectConfigurationId),
      ),
    )
    .where(
      and(
        eq(studentMarks.schoolId, schoolId),
        eq(examSubjectConfigurations.examClassConfigurationId, classConfigId),
        sql`${studentMarks.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  if (row) return true;
  const [draftRow] = await db
    .select({ id: studentMarkDrafts.id })
    .from(studentMarkDrafts)
    .innerJoin(
      marksSheets,
      and(eq(marksSheets.schoolId, studentMarkDrafts.schoolId), eq(marksSheets.id, studentMarkDrafts.marksSheetId)),
    )
    .innerJoin(
      examSubjectConfigurations,
      and(
        eq(examSubjectConfigurations.schoolId, marksSheets.schoolId),
        eq(examSubjectConfigurations.id, marksSheets.examSubjectConfigurationId),
      ),
    )
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(examSubjectConfigurations.examClassConfigurationId, classConfigId),
        sql`${studentMarkDrafts.status} <> 'NOT_ENTERED'`,
      ),
    )
    .limit(1);
  return Boolean(draftRow);
}

export async function listEligibleStudents(
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
  isOptional: boolean,
) {
  const conditions: SQL[] = [
    eq(students.schoolId, schoolId),
    eq(students.academicYearId, academicYearId),
    eq(students.classId, classId),
    eq(students.status, 'ACTIVE'),
  ];

  if (isOptional) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(studentSubjectRegistrations)
          .where(
            and(
              eq(studentSubjectRegistrations.schoolId, students.schoolId),
              eq(studentSubjectRegistrations.studentId, students.id),
              eq(studentSubjectRegistrations.academicYearId, academicYearId),
              eq(studentSubjectRegistrations.classId, classId),
              eq(studentSubjectRegistrations.subjectId, subjectId),
              eq(studentSubjectRegistrations.status, 'ACTIVE'),
            ),
          ),
      ),
    );
  }

  return db
    .select({
      studentId: students.id,
      rollNumber: students.rollNumber,
      fullName: students.fullName,
    })
    .from(students)
    .where(and(...conditions))
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));
}

/**
 * Active students in the class who have opted out of an optional subject.
 * They are reported for display only — no marks row is created for them, so
 * they never enter completion counts, publication readiness or aggregates.
 */
export async function listOptedOutStudents(
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
) {
  return db
    .select({
      studentId: students.id,
      rollNumber: students.rollNumber,
      fullName: students.fullName,
    })
    .from(students)
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.academicYearId, academicYearId),
        eq(students.classId, classId),
        eq(students.status, 'ACTIVE'),
        notExists(
          db
            .select({ one: sql`1` })
            .from(studentSubjectRegistrations)
            .where(
              and(
                eq(studentSubjectRegistrations.schoolId, students.schoolId),
                eq(studentSubjectRegistrations.studentId, students.id),
                eq(studentSubjectRegistrations.academicYearId, academicYearId),
                eq(studentSubjectRegistrations.classId, classId),
                eq(studentSubjectRegistrations.subjectId, subjectId),
                eq(studentSubjectRegistrations.status, 'ACTIVE'),
              ),
            ),
        ),
      ),
    )
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));
}

export async function findMarksheetHeader(schoolId: string, id: string) {
  const window = examWindow();
  const examDates = examWindowDates(window, academicYears);
  const [row] = await db
    .select({
      marksheet: marksSheets,
      config: examSubjectConfigurations,
      classConfigId: examClassConfigurations.id,
      classId: examClassConfigurations.classId,
      className: classes.name,
      examId: examinations.id,
      examName: examinations.name,
      examStatus: examinations.status,
      examStartDate: examDates.startDate,
      examEndDate: examDates.endDate,
      academicYearId: academicYears.id,
      academicYearName: academicYears.name,
      subjectId: subjects.id,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      gradingSchemeId: gradingSchemes.id,
      gradingSchemeName: gradingSchemes.name,
      assignedTeacherId: examSubjectConfigurations.assignedTeacherId,
      assignedTeacherName: users.fullName,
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
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .leftJoin(
      window,
      and(
        eq(window.schoolId, examinations.schoolId),
        eq(window.examinationId, examinations.id),
      ),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .innerJoin(
      gradingSchemes,
      and(
        eq(gradingSchemes.schoolId, examSubjectConfigurations.schoolId),
        eq(gradingSchemes.id, examSubjectConfigurations.gradingSchemeId),
      ),
    )
    .leftJoin(
      users,
      and(eq(users.schoolId, examSubjectConfigurations.schoolId), eq(users.id, examSubjectConfigurations.assignedTeacherId)),
    )
    .where(and(eq(marksSheets.schoolId, schoolId), eq(marksSheets.id, id)))
    .limit(1);
  if (!row) return null;
  const evaluations = await listMarksheetComponents(schoolId, row.config.id);
  return { ...row, evaluations };
}

export async function listMarksheetComponents(schoolId: string, configId: string) {
  return db
    .select()
    .from(assessmentComponents)
    .where(
      and(
        eq(assessmentComponents.schoolId, schoolId),
        eq(assessmentComponents.examSubjectConfigurationId, configId),
      ),
    )
    .orderBy(asc(assessmentComponents.displayOrder), asc(assessmentComponents.name));
}

/** Batch component lookup for list views (one query instead of one per row). */
export async function listMarksheetComponentsByConfigs(schoolId: string, configIds: string[]) {
  if (configIds.length === 0) return [];
  return db
    .select()
    .from(assessmentComponents)
    .where(
      and(
        eq(assessmentComponents.schoolId, schoolId),
        inArray(assessmentComponents.examSubjectConfigurationId, configIds),
      ),
    )
    .orderBy(asc(assessmentComponents.displayOrder), asc(assessmentComponents.name));
}

/**
 * Eligible-student counts for several marksheet configs at once. Configs that
 * share an academic year / class / subject / optionality are queried once.
 */
/**
 * Counts active students for many (year, class, subject, optionality) keys in
 * two grouped queries instead of one roster query per subject.
 */
async function countEligibleStudentsByKeys(
  schoolId: string,
  configs: Array<{
    academicYearId: string;
    classId: string;
    subjectId: string;
    isOptional: boolean;
  }>,
): Promise<Map<string, number>> {
  const unique = new Map<string, (typeof configs)[number]>();
  for (const config of configs) {
    unique.set(
      `${config.academicYearId}|${config.classId}|${config.subjectId}|${config.isOptional}`,
      config,
    );
  }
  const values = [...unique.values()];
  if (values.length === 0) return new Map();
  const academicYearIds = [...new Set(values.map((config) => config.academicYearId))];
  const classIds = [...new Set(values.map((config) => config.classId))];
  const [totals, optionalCounts] = await Promise.all([
    db
      .select({
        academicYearId: students.academicYearId,
        classId: students.classId,
        count: sql<number>`count(*)::int`,
      })
      .from(students)
      .where(
        and(
          eq(students.schoolId, schoolId),
          inArray(students.academicYearId, academicYearIds),
          inArray(students.classId, classIds),
          eq(students.status, 'ACTIVE'),
        ),
      )
      .groupBy(students.academicYearId, students.classId),
    db
      .select({
        academicYearId: students.academicYearId,
        classId: students.classId,
        subjectId: studentSubjectRegistrations.subjectId,
        count: sql<number>`count(*)::int`,
      })
      .from(students)
      .innerJoin(
        studentSubjectRegistrations,
        and(
          eq(studentSubjectRegistrations.schoolId, students.schoolId),
          eq(studentSubjectRegistrations.studentId, students.id),
          eq(studentSubjectRegistrations.academicYearId, students.academicYearId),
          eq(studentSubjectRegistrations.classId, students.classId),
          eq(studentSubjectRegistrations.status, 'ACTIVE'),
        ),
      )
      .where(
        and(
          eq(students.schoolId, schoolId),
          inArray(students.academicYearId, academicYearIds),
          inArray(students.classId, classIds),
          eq(students.status, 'ACTIVE'),
        ),
      )
      .groupBy(
        students.academicYearId,
        students.classId,
        studentSubjectRegistrations.subjectId,
      ),
  ]);

  const totalByClass = new Map(
    totals.map((row) => [`${row.academicYearId}|${row.classId}`, row.count]),
  );
  const optionalBySubject = new Map(
    optionalCounts.map((row) => [
      `${row.academicYearId}|${row.classId}|${row.subjectId}`,
      row.count,
    ]),
  );
  const counts = new Map<string, number>();
  for (const config of values) {
    const classKey = `${config.academicYearId}|${config.classId}`;
    const subjectKey = `${classKey}|${config.subjectId}`;
    counts.set(
      `${subjectKey}|${config.isOptional}`,
      config.isOptional
        ? (optionalBySubject.get(subjectKey) ?? 0)
        : (totalByClass.get(classKey) ?? 0),
    );
  }
  return counts;
}

export async function countEligibleStudentsByConfigs(
  schoolId: string,
  configs: Array<{
    configId: string;
    academicYearId: string;
    classId: string;
    subjectId: string;
    isOptional: boolean;
  }>,
): Promise<Map<string, number>> {
  const countsByKey = await countEligibleStudentsByKeys(schoolId, configs);
  return new Map(
    configs.map((config) => [
      config.configId,
      countsByKey.get(
        `${config.academicYearId}|${config.classId}|${config.subjectId}|${config.isOptional}`,
      ) ?? 0,
    ]),
  );
}

export async function listMarksheetRows(schoolId: string, marksheetId: string) {
  const rows = await db
    .select({
      mark: studentMarks,
      rollNumber: students.rollNumber,
      studentId: students.id,
      studentName: students.fullName,
    })
    .from(studentMarks)
    .innerJoin(
      students,
      and(eq(students.schoolId, studentMarks.schoolId), eq(students.id, studentMarks.studentId)),
    )
    .where(and(eq(studentMarks.schoolId, schoolId), eq(studentMarks.marksSheetId, marksheetId)))
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));

  const markIds = rows.map((row) => row.mark.id);
  const components =
    markIds.length === 0
      ? []
      : await db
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

/** Draft workspace rows, shaped like listMarksheetRows so callers can swap them. */
export async function listMarksheetDraftRows(
  schoolId: string,
  marksheetId: string,
  ownerUserId?: string,
) {
  const rows = await db
    .select({
      mark: studentMarkDrafts,
      rollNumber: students.rollNumber,
      studentId: students.id,
      studentName: students.fullName,
    })
    .from(studentMarkDrafts)
    .innerJoin(
      students,
      and(eq(students.schoolId, studentMarkDrafts.schoolId), eq(students.id, studentMarkDrafts.studentId)),
    )
    .where(
      and(
        eq(studentMarkDrafts.schoolId, schoolId),
        eq(studentMarkDrafts.marksSheetId, marksheetId),
        ownerUserId ? eq(studentMarkDrafts.ownerUserId, ownerUserId) : undefined,
      ),
    )
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName));

  const markIds = rows.map((row) => row.mark.id);
  const components =
    markIds.length === 0
      ? []
      : await db
          .select()
          .from(studentMarkComponentDrafts)
          .where(
            and(
              eq(studentMarkComponentDrafts.schoolId, schoolId),
              inArray(studentMarkComponentDrafts.studentMarkId, markIds),
            ),
          );

  return rows.map((row) => ({
    ...row,
    components: components.filter((component) => component.studentMarkId === row.mark.id),
  }));
}

type MarksheetListFilters = {
  examinationId?: string;
  academicYearId?: string;
  classId?: string;
  subjectId?: string;
  status?: 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'PUBLISHED' | 'APPROVED' | 'COMPLETED';
};

/** Shared WHERE clause for the marksheet list and its count query. */
function marksheetListConditions(schoolId: string, filters: MarksheetListFilters, teacherId?: string): SQL {
  const conditions: SQL[] = [eq(marksSheets.schoolId, schoolId)];
  if (filters.examinationId) conditions.push(eq(examClassConfigurations.examinationId, filters.examinationId));
  if (filters.academicYearId) conditions.push(eq(examinations.academicYearId, filters.academicYearId));
  if (filters.classId) conditions.push(eq(examClassConfigurations.classId, filters.classId));
  if (filters.subjectId) conditions.push(eq(examSubjectConfigurations.subjectId, filters.subjectId));
  if (filters.status) conditions.push(eq(marksSheets.status, filters.status));

  if (teacherId) {
    conditions.push(eq(examSubjectConfigurations.schoolId, schoolId));
    conditions.push(
      or(
        eq(examSubjectConfigurations.assignedTeacherId, teacherId),
        exists(
          db
            .select({ one: sql`1` })
            .from(examTeacherAssignments)
            .where(
              and(
                eq(examTeacherAssignments.schoolId, marksSheets.schoolId),
                eq(examTeacherAssignments.examSubjectConfigurationId, marksSheets.examSubjectConfigurationId),
                eq(examTeacherAssignments.teacherId, teacherId),
              ),
            ),
        ),
      )!,
    );
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(teacherSubjectAssignments)
          .where(
            and(
              eq(teacherSubjectAssignments.schoolId, marksSheets.schoolId),
              eq(teacherSubjectAssignments.academicYearId, examinations.academicYearId),
              eq(teacherSubjectAssignments.classId, examClassConfigurations.classId),
              eq(teacherSubjectAssignments.subjectId, examSubjectConfigurations.subjectId),
              eq(teacherSubjectAssignments.teacherId, teacherId),
              eq(teacherSubjectAssignments.isActive, true),
            ),
          ),
      ),
    );
  }

  return and(...conditions)!;
}

/** Join shape shared by the paginated list query. */
function marksheetListSelect() {
  return db
    .select({
      marksheet: marksSheets,
      config: examSubjectConfigurations,
      examId: examinations.id,
      examName: examinations.name,
      examStatus: examinations.status,
      academicYearId: academicYears.id,
      academicYearName: academicYears.name,
      classId: examClassConfigurations.classId,
      className: classes.name,
      subjectId: subjects.id,
      subjectName: subjects.name,
      assignedTeacherName: users.fullName,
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
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, examinations.schoolId),
        eq(academicYears.id, examinations.academicYearId),
      ),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, examClassConfigurations.schoolId), eq(classes.id, examClassConfigurations.classId)),
    )
    .innerJoin(
      subjects,
      and(eq(subjects.schoolId, examSubjectConfigurations.schoolId), eq(subjects.id, examSubjectConfigurations.subjectId)),
    )
    .leftJoin(
      users,
      and(eq(users.schoolId, examSubjectConfigurations.schoolId), eq(users.id, examSubjectConfigurations.assignedTeacherId)),
    );
}

/** List marksheet rows, optionally paginated in SQL instead of in memory. */
export async function listMarksheetListRows(
  schoolId: string,
  filters: MarksheetListFilters,
  teacherId?: string,
  pagination?: { limit: number; offset: number },
) {
  const conditions = marksheetListConditions(schoolId, filters, teacherId);
  const query = marksheetListSelect()
    .where(conditions)
    .orderBy(desc(marksSheets.updatedAt));
  return pagination ? query.limit(pagination.limit).offset(pagination.offset) : query;
}

/** Count marksheet rows matching the same filters as listMarksheetListRows. */
export async function countMarksheetListRows(
  schoolId: string,
  filters: MarksheetListFilters,
  teacherId?: string,
) {
  const conditions = marksheetListConditions(schoolId, filters, teacherId);
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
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
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .where(conditions);
  return row?.count ?? 0;
}

export async function isExamTeacherAuthorized(
  schoolId: string,
  teacherId: string,
  marksheetId: string,
) {
  const [row] = await db
    .select({ id: marksSheets.id })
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
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .where(
      and(
        eq(marksSheets.schoolId, schoolId),
        eq(marksSheets.id, marksheetId),
        or(
          eq(examSubjectConfigurations.assignedTeacherId, teacherId),
          exists(
            db
              .select({ one: sql`1` })
              .from(examTeacherAssignments)
              .where(
                and(
                  eq(examTeacherAssignments.schoolId, marksSheets.schoolId),
                  eq(examTeacherAssignments.examSubjectConfigurationId, marksSheets.examSubjectConfigurationId),
                  eq(examTeacherAssignments.teacherId, teacherId),
                ),
              ),
          ),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(teacherSubjectAssignments)
            .where(
              and(
                eq(teacherSubjectAssignments.schoolId, marksSheets.schoolId),
                eq(teacherSubjectAssignments.academicYearId, examinations.academicYearId),
                eq(teacherSubjectAssignments.classId, examClassConfigurations.classId),
                eq(teacherSubjectAssignments.subjectId, examSubjectConfigurations.subjectId),
                eq(teacherSubjectAssignments.teacherId, teacherId),
                eq(teacherSubjectAssignments.isActive, true),
              ),
            ),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function listAuthorizedConfigIds(
  schoolId: string,
  teacherId: string,
  examinationId: string,
) {
  const rows = await db
    .select({ id: examSubjectConfigurations.id })
    .from(examSubjectConfigurations)
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
        eq(examClassConfigurations.id, examSubjectConfigurations.examClassConfigurationId),
      ),
    )
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
        or(
          eq(examSubjectConfigurations.assignedTeacherId, teacherId),
          exists(
            db
              .select({ one: sql`1` })
              .from(examTeacherAssignments)
              .where(
                and(
                  eq(examTeacherAssignments.schoolId, examSubjectConfigurations.schoolId),
                  eq(examTeacherAssignments.examSubjectConfigurationId, examSubjectConfigurations.id),
                  eq(examTeacherAssignments.teacherId, teacherId),
                ),
              ),
          ),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(teacherSubjectAssignments)
            .where(
              and(
                eq(teacherSubjectAssignments.schoolId, examSubjectConfigurations.schoolId),
                eq(teacherSubjectAssignments.academicYearId, examinations.academicYearId),
                eq(teacherSubjectAssignments.classId, examClassConfigurations.classId),
                eq(teacherSubjectAssignments.subjectId, examSubjectConfigurations.subjectId),
                eq(teacherSubjectAssignments.teacherId, teacherId),
                eq(teacherSubjectAssignments.isActive, true),
              ),
            ),
        ),
      ),
    );
  return rows.map((row) => row.id);
}

