import { notFound } from '../../shared/errors.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as repo from './admit-cards.repository.js';

export interface AdmitCardScheduleItem {
  id: string;
  subjectId: string;
  isOptional: boolean;
  subjectName: string;
  subjectCode: string | null;
  evaluationType: 'WRITTEN' | 'ORAL' | null;
  fullMarks: number;
  status: string;
  schedule: {
    examDate: string | null;
    startTime: string | null;
    endTime: string | null;
  } | null;
}

export interface AdmitCardStudentItem {
  id: string;
  fullName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  rollNumber: string | null;
  dateOfBirth: string;
  guardianName: string;
  address: string | null;
  /** Cloudinary-hosted student photo; null until one is uploaded. */
  photoDataUrl: string | null;
  /** Reserved: student signatures are not collected yet. */
  signatureDataUrl: null;
  /** Elective subjects this student is registered for; opted-out ones are hidden. */
  optedInSubjectIds: string[];
}

export interface AdmitCardBundle {
  examination: {
    id: string;
    name: string;
    status: string;
    startDate: string;
    endDate: string;
  };
  academicYear: { id: string; name: string };
  school: {
    id: string;
    name: string;
    motto: string | null;
    branchName: string | null;
    logoKey: string | null;
    address: string;
    trustName: string | null;
    registrationNumber: string | null;
    udiseCode: string | null;
  };
  class: {
    classId: string;
    className: string;
    classLevel: number;
  };
  schedule: AdmitCardScheduleItem[];
  students: AdmitCardStudentItem[];
  issuedBy: {
    fullName: string;
    designation: string | null;
    photoDataUrl: string | null;
    signatureDataUrl: string | null;
  };
  generatedAt: string;
}

function schoolAddress(school: {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  district: string | null;
  block: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
}): string {
  const parts = [
    school.addressLine1,
    school.addressLine2,
    school.city,
    school.district,
    school.block,
    school.state,
    school.postalCode,
    school.country,
  ]
    .filter((part): part is string => Boolean(part && part.trim()))
    .map((part) => part.trim());
  return parts
    .filter((part, index) => index === 0 || part.toLowerCase() !== parts[index - 1]!.toLowerCase())
    .join(', ');
}

function sortSchedule<T extends AdmitCardScheduleItem>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const dateA = a.schedule?.examDate ?? '9999-12-31';
    const dateB = b.schedule?.examDate ?? '9999-12-31';
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    const timeA = a.schedule?.startTime ?? '99:99';
    const timeB = b.schedule?.startTime ?? '99:99';
    if (timeA !== timeB) return timeA.localeCompare(timeB);
    const subjectOrder = a.subjectName.localeCompare(b.subjectName);
    if (subjectOrder !== 0) return subjectOrder;
    return (a.evaluationType ?? '').localeCompare(b.evaluationType ?? '');
  });
}

export async function listClasses(auth: AuthContext, examinationId: string) {
  const exam = await repo.findExamination(auth.user.schoolId, examinationId);
  if (!exam) throw notFound('Examination not found.');
  return repo.listExamClasses(auth.user.schoolId, examinationId);
}

export async function buildBundle(
  auth: AuthContext,
  examinationId: string,
  classId: string,
  studentId?: string,
): Promise<AdmitCardBundle> {
  const context = await repo.findCardContext(
    auth.user.schoolId,
    examinationId,
    classId,
  );
  if (!context) throw notFound('Examination or class not found.');

  const [scheduleRows, studentRows, issuer] = await Promise.all([
    repo.listSchedule(auth.user.schoolId, context.classConfig.id),
    repo.listStudents(
      auth.user.schoolId,
      context.exam.academicYearId,
      classId,
      studentId,
    ),
    repo.findIssuer(auth.user.schoolId, auth.user.id),
  ]);
  if (studentId && studentRows.length === 0) {
    throw notFound('Student not found in this class.');
  }

  const schedule: AdmitCardScheduleItem[] = sortSchedule(
    scheduleRows.map((row) => ({
      id: row.componentId ?? row.configId,
      subjectId: row.subjectId,
      isOptional: row.isOptional,
      countInAggregate: row.countInAggregate,
      subjectName: row.subjectName,
      subjectCode: row.subjectCode,
      evaluationType: (row.evaluationType as 'WRITTEN' | 'ORAL' | null) ?? null,
      fullMarks: Number(row.fullMarks ?? 0),
      status: row.status,
      schedule:
        row.examDate || row.startTime || row.endTime
          ? {
              examDate: row.examDate,
              startTime: row.startTime?.slice(0, 5) ?? null,
              endTime: row.endTime?.slice(0, 5) ?? null,
            }
          : null,
    })),
  );

  return {
    examination: {
      id: context.exam.id,
      name: context.exam.name,
      status: context.exam.status,
      startDate: context.examStartDate,
      endDate: context.examEndDate,
    },
    academicYear: {
      id: context.exam.academicYearId,
      name: context.academicYearName,
    },
    school: {
      id: context.school.id,
      name: context.school.name,
      motto: context.school.motto,
      branchName: context.school.branchName,
      logoKey: context.school.logoKey,
      address: schoolAddress(context.school),
      trustName: context.school.trustName,
      registrationNumber: context.school.registrationNumber,
      udiseCode: context.school.udiseCode,
    },
    class: {
      classId: context.classConfig.classId,
      className: context.classConfig.className,
      classLevel: context.classConfig.classLevel,
    },
    schedule,
    students: studentRows.map((student) => ({
      id: student.id,
      fullName: student.fullName,
      gender: student.gender,
      rollNumber: student.rollNumber,
      dateOfBirth: student.dateOfBirth,
      guardianName: student.guardianName,
      address: student.address,
      photoDataUrl: student.photoUrl ?? null,
      signatureDataUrl: null,
      optedInSubjectIds: student.optedInSubjectIds,
    })),
    issuedBy: {
      fullName: issuer?.fullName ?? 'Exam Coordinator',
      designation: issuer?.designation ?? null,
      photoDataUrl: issuer?.photoDataUrl ?? null,
      signatureDataUrl: issuer?.signatureDataUrl ?? null,
    },
    generatedAt: new Date().toISOString(),
  };
}

