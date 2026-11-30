import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * PostgreSQL enums are append-only (`03_DATABASE.md` §2).
 * Never rename, reorder or remove a value without a migration that recreates
 * the type; new values may only be appended.
 */

export const userRoleEnum = pgEnum('user_role', ['SCHOOL_ADMIN', 'TEACHER']);
export const schoolStatusEnum = pgEnum('school_status', ['ACTIVE', 'SUSPENDED']);
export const userStatusEnum = pgEnum('user_status', ['ACTIVE', 'INACTIVE', 'LOCKED']);
export const genderEnum = pgEnum('gender', ['MALE', 'FEMALE', 'OTHER']);
export const recordStatusEnum = pgEnum('record_status', ['ACTIVE', 'ARCHIVED']);
export const academicYearStatusEnum = pgEnum('academic_year_status', ['PLANNED', 'ACTIVE', 'CLOSED']);

export const studentStatusEnum = pgEnum('student_status', ['ACTIVE', 'INACTIVE']);
export const studentSubjectStatusEnum = pgEnum('student_subject_status', ['ACTIVE', 'DROPPED']);

export const examinationStatusEnum = pgEnum('examination_status', ['UNLOCKED', 'LOCKED']);
export const hallGenderPolicyEnum = pgEnum('hall_gender_policy', ['BOYS', 'GIRLS', 'BOTH']);
export const examConfigStatusEnum = pgEnum('exam_config_status', ['DRAFT', 'ACTIVE', 'ARCHIVED']);
/** v1 exposes WRITTEN and ORAL only; PRACTICAL/PROJECT can be appended later. */
export const examEvaluationTypeEnum = pgEnum('exam_evaluation_type', ['WRITTEN', 'ORAL']);
export const assessmentComponentTypeEnum = pgEnum('assessment_component_type', [
  'THEORY',
  'PRACTICAL',
  'INTERNAL',
  'TOTAL',
  'OTHER',
  'WRITTEN',
  'ORAL',
]);
export const marksheetStatusEnum = pgEnum('marksheet_status', [
  'DRAFT',
  'SUBMITTED',
  'VERIFIED',
  'REJECTED',
  'PUBLISHED',
  'APPROVED',
  'COMPLETED',
]);

/** Lightweight marks update request: one submitter, one admin decision. */
export const markUpdateRequestStatusEnum = pgEnum('mark_update_request_status', [
  'SUBMITTED',
  'ACCEPTED',
  'REJECTED',
]);
export const markEntryStatusEnum = pgEnum('mark_entry_status', [
  'NOT_ENTERED',
  'PRESENT',
  'ABSENT',
  'EXEMPTED',
]);

/** Where a student mark row was last edited from. */
export const marksEntrySourceEnum = pgEnum('marks_entry_source', ['RAPID', 'EXCEL', 'GRID']);
export type MarksEntrySource = (typeof marksEntrySourceEnum.enumValues)[number];

export const publicationTypeEnum = pgEnum('publication_type', ['EXAM_CLASS', 'OVERALL_CLASS']);
export const publicationStatusEnum = pgEnum('publication_status', ['UNPUBLISHED', 'PUBLISHED']);
export const snapshotVersionStatusEnum = pgEnum('snapshot_version_status', [
  'STAGING',
  'READY',
  'ACTIVE',
  'SUPERSEDED',
  'RETIRED',
  'FAILED',
]);
export const resultStatusEnum = pgEnum('result_status', ['PASS', 'FAIL']);
export const promotionOutcomeEnum = pgEnum('promotion_outcome', [
  'PROMOTED',
  'RETAINED',
  'PENDING',
  'NOT_APPLICABLE',
]);


export const authTokenPurposeEnum = pgEnum('auth_token_purpose', [
  'EMAIL_VERIFICATION',
  'EMAIL_OTP',
]);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type SchoolStatus = (typeof schoolStatusEnum.enumValues)[number];
export type UserStatus = (typeof userStatusEnum.enumValues)[number];
export type Gender = (typeof genderEnum.enumValues)[number];
export type RecordStatus = (typeof recordStatusEnum.enumValues)[number];
export type AcademicYearStatus = (typeof academicYearStatusEnum.enumValues)[number];
export type StudentStatus = (typeof studentStatusEnum.enumValues)[number];
export type StudentSubjectStatus = (typeof studentSubjectStatusEnum.enumValues)[number];
export type ExaminationStatus = (typeof examinationStatusEnum.enumValues)[number];
export type HallGenderPolicy = (typeof hallGenderPolicyEnum.enumValues)[number];
export type ExamConfigStatus = (typeof examConfigStatusEnum.enumValues)[number];
export type AssessmentComponentType = (typeof assessmentComponentTypeEnum.enumValues)[number];
export type MarksheetStatus = (typeof marksheetStatusEnum.enumValues)[number];
export type MarkEntryStatus = (typeof markEntryStatusEnum.enumValues)[number];
export type PublicationType = (typeof publicationTypeEnum.enumValues)[number];
export type PublicationStatus = (typeof publicationStatusEnum.enumValues)[number];
export type SnapshotVersionStatus = (typeof snapshotVersionStatusEnum.enumValues)[number];
export type ResultStatus = (typeof resultStatusEnum.enumValues)[number];
export type PromotionOutcome = (typeof promotionOutcomeEnum.enumValues)[number];
export type AuthTokenPurpose = (typeof authTokenPurposeEnum.enumValues)[number];
