import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import { examWindow, examWindowDates } from '../../db/exam-window.js';
import {
  academicYears,
  assessmentComponents,
  classes,
  examClassConfigurations,
  examSubjectConfigurations,
  examinations,
  schools,
  studentSubjectRegistrations,
  students,
  subjects,
  users,
} from '../../db/schema/index.js';

/** Hard ceiling for one generated document batch. */
export const MAX_ADMIT_CARD_STUDENTS = 500;

export async function findExamination(schoolId: string, examinationId: string) {
  const window = examWindow();
  const examDates = examWindowDates(window, academicYears);
  const [row] = await db
    .select({
      id: examinations.id,
      name: examinations.name,
      status: examinations.status,
      academicYearId: examinations.academicYearId,
      academicYearName: academicYears.name,
      startDate: examDates.startDate,
      endDate: examDates.endDate,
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
    .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, examinationId)))
    .limit(1);
  return row ?? null;
}

export async function findCardContext(
  schoolId: string,
  examinationId: string,
  classId: string,
) {
  const window = examWindow();
  const examDates = examWindowDates(window, academicYears);
  const [examRow] = await db
    .select({
      exam: examinations,
      academicYearName: academicYears.name,
      school: schools,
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
    .innerJoin(schools, eq(schools.id, examinations.schoolId))
    .where(and(eq(examinations.schoolId, schoolId), eq(examinations.id, examinationId)))
    .limit(1);
  if (!examRow) return null;

  const [classRow] = await db
    .select({
      id: examClassConfigurations.id,
      classId: classes.id,
      className: classes.name,
      classLevel: classes.level,
    })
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
        eq(examClassConfigurations.classId, classId),
      ),
    )
    .limit(1);
  if (!classRow) return null;

  return { ...examRow, classConfig: classRow };
}

export async function listExamClasses(schoolId: string, examinationId: string) {
  return db
    .select({
      classId: classes.id,
      className: classes.name,
      classLevel: classes.level,
      subjectCount: sql<number>`count(${examSubjectConfigurations.id})::int`,
    })
    .from(examClassConfigurations)
    .innerJoin(
      classes,
      and(
        eq(classes.schoolId, examClassConfigurations.schoolId),
        eq(classes.id, examClassConfigurations.classId),
      ),
    )
    .leftJoin(
      examSubjectConfigurations,
      and(
        eq(examSubjectConfigurations.schoolId, examClassConfigurations.schoolId),
        eq(
          examSubjectConfigurations.examClassConfigurationId,
          examClassConfigurations.id,
        ),
      ),
    )
    .where(
      and(
        eq(examClassConfigurations.schoolId, schoolId),
        eq(examClassConfigurations.examinationId, examinationId),
      ),
    )
    .groupBy(classes.id, classes.name, classes.level)
    .orderBy(asc(classes.level), asc(classes.name));
}

export async function listSchedule(schoolId: string, examClassConfigurationId: string) {
  return db
    .select({
      configId: examSubjectConfigurations.id,
      subjectId: examSubjectConfigurations.subjectId,
      isOptional: examSubjectConfigurations.isOptional,
      countInAggregate: examSubjectConfigurations.countInAggregate,
      componentId: assessmentComponents.id,
      evaluationType: assessmentComponents.componentType,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      examDate: assessmentComponents.examDate,
      startTime: assessmentComponents.startTime,
      endTime: assessmentComponents.endTime,
      fullMarks: assessmentComponents.maxMarks,
      displayOrder: examSubjectConfigurations.displayOrder,
      componentOrder: assessmentComponents.displayOrder,
      status: examSubjectConfigurations.status,
    })
    .from(examSubjectConfigurations)
    .innerJoin(
      subjects,
      and(
        eq(subjects.schoolId, examSubjectConfigurations.schoolId),
        eq(subjects.id, examSubjectConfigurations.subjectId),
      ),
    )
    .leftJoin(
      assessmentComponents,
      and(
        eq(assessmentComponents.schoolId, examSubjectConfigurations.schoolId),
        eq(
          assessmentComponents.examSubjectConfigurationId,
          examSubjectConfigurations.id,
        ),
        inArray(assessmentComponents.componentType, ['WRITTEN', 'ORAL']),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(
          examSubjectConfigurations.examClassConfigurationId,
          examClassConfigurationId,
        ),
      ),
    )
    .orderBy(
      asc(examSubjectConfigurations.isOptional),
      asc(examSubjectConfigurations.createdAt),
      asc(examSubjectConfigurations.displayOrder),
      asc(subjects.name),
      asc(assessmentComponents.displayOrder),
    );
}

export async function listStudents(
  schoolId: string,
  academicYearId: string,
  classId: string,
  studentId?: string,
) {
  const conditions = [
    eq(students.schoolId, schoolId),
    eq(students.academicYearId, academicYearId),
    eq(students.classId, classId),
    eq(students.status, 'ACTIVE'),
  ];
  if (studentId) conditions.push(eq(students.id, studentId));

  const rows = await db
    .select({
      id: students.id,
      fullName: students.fullName,
      gender: students.gender,
      rollNumber: students.rollNumber,
      dateOfBirth: students.dateOfBirth,
      guardianName: students.guardianName,
      address: students.address,
      photoUrl: students.photoUrl,
    })
    .from(students)
    .where(and(...conditions))
    .orderBy(...orderByRollNumber(students.rollNumber, students.fullName))
    .limit(MAX_ADMIT_CARD_STUDENTS);

  const registrations = await db
    .select({
      studentId: studentSubjectRegistrations.studentId,
      subjectId: studentSubjectRegistrations.subjectId,
    })
    .from(studentSubjectRegistrations)
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.academicYearId, academicYearId),
        eq(studentSubjectRegistrations.classId, classId),
        eq(studentSubjectRegistrations.status, 'ACTIVE'),
      ),
    );
  const optedIn = new Map<string, Set<string>>();
  for (const row of registrations) {
    const set = optedIn.get(row.studentId) ?? new Set<string>();
    set.add(row.subjectId);
    optedIn.set(row.studentId, set);
  }

  // Postgres sorts NULLs first in ASC order; admit cards read better with named rolls first.
  return rows
    .map((row) => ({
      ...row,
      optedInSubjectIds: [...(optedIn.get(row.id) ?? [])],
    }))
    .sort((a, b) => {
      if (a.rollNumber && !b.rollNumber) return -1;
      if (!a.rollNumber && b.rollNumber) return 1;
      return 0;
    });
}

export async function findIssuer(schoolId: string, userId: string) {
  const [row] = await db
    .select({
      fullName: users.fullName,
      designation: users.designation,
      photoDataUrl: users.photoDataUrl,
      signatureDataUrl: users.signatureDataUrl,
    })
    .from(users)
    .where(and(eq(users.schoolId, schoolId), eq(users.id, userId)))
    .limit(1);
  return row ?? null;
}
