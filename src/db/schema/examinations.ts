import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { academicYears } from './academic-years.js';
import { classes, subjects } from './classes.js';
import {
  assessmentComponentTypeEnum,
  examConfigStatusEnum,
  examEvaluationTypeEnum,
  examinationStatusEnum,
  markEntryStatusEnum,
  marksEntrySourceEnum,
  marksheetStatusEnum,
} from './enums.js';
import { gradingSchemes } from './grading.js';
import { schools } from './schools.js';
import { students } from './students.js';
import { users } from './users.js';

/**
 * Named assessment for one academic year. The exam-wide date window is derived
 * from the assessment schedule (`assessment_components.exam_date`), not stored
 * on the examination itself.
 */
export const examinations = pgTable(
  'examinations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    academicYearId: uuid('academic_year_id').notNull(),
    name: text('name').notNull(),
    /** Print/display order of the examination within its academic year. */
    sequenceNumber: smallint('sequence_number').notNull(),
    description: text('description'),
    status: examinationStatusEnum('status').notNull().default('UNLOCKED'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('examinations_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('examinations_year_name_uq').on(t.schoolId, t.academicYearId, t.name),
    uniqueIndex('examinations_year_sequence_uq').on(
      t.schoolId,
      t.academicYearId,
      t.sequenceNumber,
    ),
    index('examinations_school_year_status_idx').on(t.schoolId, t.academicYearId, t.status),
    index('examinations_school_status_idx').on(t.schoolId, t.status),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'examinations_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'examinations_created_by_fk',
    }).onDelete('restrict'),
    check('examinations_name_len', sql`char_length(${t.name}) between 2 and 120`),
    check('examinations_sequence_number_positive', sql`${t.sequenceNumber} >= 1`),
    check(
      'examinations_description_len',
      sql`${t.description} is null or char_length(${t.description}) <= 1000`,
    ),
  ],
);

export type Examination = typeof examinations.$inferSelect;
export type NewExamination = typeof examinations.$inferInsert;

/**
 * Evaluation types enabled for an examination. One row per type only — the
 * full marks and schedule for each type are configured per class subject in
 * `assessment_components` (see migration 0022). At least one row is required.
 */
export const examEvaluations = pgTable(
  'exam_evaluations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examinationId: uuid('examination_id').notNull(),
    evaluationType: examEvaluationTypeEnum('evaluation_type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('exam_evaluations_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('exam_evaluations_exam_type_uq').on(
      t.schoolId,
      t.examinationId,
      t.evaluationType,
    ),
    index('exam_evaluations_exam_idx').on(t.schoolId, t.examinationId),
    foreignKey({
      columns: [t.schoolId, t.examinationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'exam_evaluations_exam_fk',
    }).onDelete('restrict'),
  ],
);

export type ExamEvaluation = typeof examEvaluations.$inferSelect;
export type NewExamEvaluation = typeof examEvaluations.$inferInsert;

/** Join of one examination and one class. Owns the subject configurations. */
export const examClassConfigurations = pgTable(
  'exam_class_configurations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examinationId: uuid('examination_id').notNull(),
    classId: uuid('class_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('exam_class_configurations_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('exam_class_configurations_exam_class_uq').on(
      t.schoolId,
      t.examinationId,
      t.classId,
    ),
    index('exam_class_configurations_exam_idx').on(t.schoolId, t.examinationId),
    index('exam_class_configurations_class_idx').on(t.schoolId, t.classId),
    foreignKey({
      columns: [t.schoolId, t.examinationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'exam_class_configurations_exam_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'exam_class_configurations_class_fk',
    }).onDelete('restrict'),
  ],
);

export type ExamClassConfiguration = typeof examClassConfigurations.$inferSelect;
export type NewExamClassConfiguration = typeof examClassConfigurations.$inferInsert;

/**
 * Per-subject exam configuration. Full marks are stored on the evaluation
 * rows (assessment_components.max_marks) and derived as their sum; pass/fail
 * comes from the grading scheme bands, so neither value is stored here.
 */
export const examSubjectConfigurations = pgTable(
  'exam_subject_configurations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examClassConfigurationId: uuid('exam_class_configuration_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    gradingSchemeId: uuid('grading_scheme_id').notNull(),
    isOptional: boolean('is_optional').notNull().default(false),
    /** Snapshot of the class-subject flag used by result calculation. */
    countInAggregate: boolean('count_in_aggregate').notNull().default(true),
    /** Admin-set deadline for marks entry; null keeps the window open-ended. */
    marksEntryEndAt: timestamp('marks_entry_end_at', { withTimezone: true }),
    assignedTeacherId: uuid('assigned_teacher_id'),
    displayOrder: smallint('display_order').notNull().default(0),
    status: examConfigStatusEnum('status').notNull().default('DRAFT'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('exam_subject_configurations_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('exam_subject_configurations_class_subject_uq').on(
      t.schoolId,
      t.examClassConfigurationId,
      t.subjectId,
    ),
    index('exam_subject_configurations_class_idx').on(t.schoolId, t.examClassConfigurationId),
    index('exam_subject_configurations_year_subject_idx').on(t.schoolId, t.subjectId),
    index('exam_subject_configurations_teacher_idx').on(t.schoolId, t.assignedTeacherId),
    foreignKey({
      columns: [t.schoolId, t.examClassConfigurationId],
      foreignColumns: [examClassConfigurations.schoolId, examClassConfigurations.id],
      name: 'exam_subject_configurations_class_config_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.subjectId],
      foreignColumns: [subjects.schoolId, subjects.id],
      name: 'exam_subject_configurations_subject_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.gradingSchemeId],
      foreignColumns: [gradingSchemes.schoolId, gradingSchemes.id],
      name: 'exam_subject_configurations_grading_scheme_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.assignedTeacherId],
      foreignColumns: [users.schoolId, users.id],
      name: 'exam_subject_configurations_teacher_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'exam_subject_configurations_created_by_fk',
    }).onDelete('restrict'),
    check('exam_subject_configurations_display_order_nonneg', sql`${t.displayOrder} >= 0`),
  ],
);

export type ExamSubjectConfiguration = typeof examSubjectConfigurations.$inferSelect;
export type NewExamSubjectConfiguration = typeof examSubjectConfigurations.$inferInsert;

/**
 * Authorizes additional teachers beyond `assigned_teacher_id`. Both require an
 * active teacher subject assignment for the class/subject.
 */
export const examTeacherAssignments = pgTable(
  'exam_teacher_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examSubjectConfigurationId: uuid('exam_subject_configuration_id').notNull(),
    teacherId: uuid('teacher_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('exam_teacher_assignments_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('exam_teacher_assignments_config_teacher_uq').on(
      t.schoolId,
      t.examSubjectConfigurationId,
      t.teacherId,
    ),
    index('exam_teacher_assignments_teacher_idx').on(t.schoolId, t.teacherId),
    foreignKey({
      columns: [t.schoolId, t.examSubjectConfigurationId],
      foreignColumns: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
      name: 'exam_teacher_assignments_config_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.teacherId],
      foreignColumns: [users.schoolId, users.id],
      name: 'exam_teacher_assignments_teacher_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'exam_teacher_assignments_created_by_fk',
    }).onDelete('restrict'),
  ],
);

export type ExamTeacherAssignment = typeof examTeacherAssignments.$inferSelect;
export type NewExamTeacherAssignment = typeof examTeacherAssignments.$inferInsert;

/**
 * One enabled evaluation type for a class subject. `component_type` holds the
 * evaluation type (WRITTEN/ORAL) and `max_marks` its full marks; `exam_date`
 * and the time window are that evaluation's schedule. Subject full marks are
 * the sum of these rows and pass/fail comes from the grading scheme bands.
 */
export const assessmentComponents = pgTable(
  'assessment_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examSubjectConfigurationId: uuid('exam_subject_configuration_id').notNull(),
    name: text('name').notNull(),
    componentType: assessmentComponentTypeEnum('component_type').notNull(),
    maxMarks: numeric('max_marks', { precision: 7, scale: 2 }).notNull(),
    examDate: date('exam_date', { mode: 'string' }),
    startTime: time('start_time'),
    endTime: time('end_time'),
    /** Admin-set marks entry deadline for this evaluation; null keeps it open. */
    marksEntryDeadline: timestamp('marks_entry_deadline', { withTimezone: true }),
    displayOrder: smallint('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('assessment_components_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('assessment_components_config_name_uq').on(
      t.schoolId,
      t.examSubjectConfigurationId,
      t.name,
    ),
    index('assessment_components_config_order_idx').on(
      t.schoolId,
      t.examSubjectConfigurationId,
      t.displayOrder,
    ),
    index('assessment_components_exam_date_idx').on(t.examDate),
    foreignKey({
      columns: [t.schoolId, t.examSubjectConfigurationId],
      foreignColumns: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
      name: 'assessment_components_config_fk',
    }).onDelete('restrict'),
    check('assessment_components_name_len', sql`char_length(${t.name}) between 1 and 60`),
    check('assessment_components_max_marks_positive', sql`${t.maxMarks} > 0`),
    check('assessment_components_display_order_nonneg', sql`${t.displayOrder} >= 0`),
    check(
      'assessment_components_time_order',
      sql`${t.endTime} is null or ${t.startTime} is null or ${t.endTime} > ${t.startTime}`,
    ),
  ],
);

export type AssessmentComponent = typeof assessmentComponents.$inferSelect;
export type NewAssessmentComponent = typeof assessmentComponents.$inferInsert;

/**
 * Editable marks document for one exam subject configuration. `version` is the
 * optimistic-concurrency token and increments on every successful write.
 */
export interface MarksheetSubmittedEvaluation {
  componentId: string;
  ownerUserId: string;
  submittedAt: string;
  version: number;
}

export const marksSheets = pgTable(
  'marks_sheets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    examSubjectConfigurationId: uuid('exam_subject_configuration_id').notNull(),
    /** Evaluation/component this marksheet belongs to. Null for legacy config-level sheets. */
    assessmentComponentId: uuid('assessment_component_id'),
    status: marksheetStatusEnum('status').notNull().default('DRAFT'),
    version: integer('version').notNull().default(1),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by'),
    /** Evaluation-level submissions still awaiting acceptance, with their owners. */
    submittedEvaluations: jsonb('submitted_evaluations')
      .$type<MarksheetSubmittedEvaluation[]>()
      .notNull()
      .default([]),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by'),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by'),
    rejectionReason: text('rejection_reason'),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedBy: uuid('reopened_by'),
    reopenReason: text('reopen_reason'),
    firstPublishedAt: timestamp('first_published_at', { withTimezone: true }),
    lastModifiedBy: uuid('last_modified_by'),
    lastModifiedAt: timestamp('last_modified_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('marks_sheets_school_id_id_uq').on(t.schoolId, t.id),
    // Legacy config-level uniqueness replaced by per-evaluation uniqueness below.
    uniqueIndex('marks_sheets_config_component_uq')
      .on(t.schoolId, t.examSubjectConfigurationId, t.assessmentComponentId)
      .where(sql`${t.assessmentComponentId} is not null`),
    index('marks_sheets_school_status_idx').on(t.schoolId, t.status),
    index('marks_sheets_school_updated_idx').on(t.schoolId, t.updatedAt),
    index('marks_sheets_component_idx').on(t.schoolId, t.assessmentComponentId),
    foreignKey({
      columns: [t.schoolId, t.examSubjectConfigurationId],
      foreignColumns: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
      name: 'marks_sheets_exam_subject_configuration_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.assessmentComponentId],
      foreignColumns: [assessmentComponents.schoolId, assessmentComponents.id],
      name: 'marks_sheets_assessment_component_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.submittedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_submitted_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.verifiedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_verified_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.rejectedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_rejected_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.reopenedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_reopened_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.lastModifiedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_last_modified_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_sheets_created_by_fk',
    }).onDelete('restrict'),
    check('marks_sheets_version_positive', sql`${t.version} >= 1`),
    check(
      'marks_sheets_rejection_reason_len',
      sql`${t.rejectionReason} is null or char_length(${t.rejectionReason}) between 3 and 500`,
    ),
    check(
      'marks_sheets_reopen_reason_len',
      sql`${t.reopenReason} is null or char_length(${t.reopenReason}) between 3 and 500`,
    ),
  ],
);

export type MarksSheet = typeof marksSheets.$inferSelect;
export type NewMarksSheet = typeof marksSheets.$inferInsert;

/**
 * Authoritative lifecycle for one evaluation inside a marksheet. The sheet's
 * `status` column is kept only as a derived compatibility cache.
 */
export const marksheetEvaluationStatuses = pgTable(
  'marksheet_evaluation_statuses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    marksheetId: uuid('marks_sheet_id').notNull(),
    assessmentComponentId: uuid('assessment_component_id').notNull(),
    status: marksheetStatusEnum('status').notNull().default('DRAFT'),
    version: integer('version').notNull().default(1),
    ownerUserId: uuid('owner_user_id'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** Legacy verification record; new approvals also write approvedAt/By. */
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: uuid('completed_by'),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by'),
    rejectionReason: text('rejection_reason'),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedBy: uuid('reopened_by'),
    reopenReason: text('reopen_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('marksheet_evaluation_statuses_sheet_component_uq').on(
      t.schoolId,
      t.marksheetId,
      t.assessmentComponentId,
    ),
    index('marksheet_evaluation_statuses_sheet_status_idx').on(
      t.schoolId,
      t.marksheetId,
      t.status,
    ),
    foreignKey({
      columns: [t.schoolId, t.marksheetId],
      foreignColumns: [marksSheets.schoolId, marksSheets.id],
      name: 'marksheet_evaluation_statuses_sheet_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.schoolId, t.assessmentComponentId],
      foreignColumns: [assessmentComponents.schoolId, assessmentComponents.id],
      name: 'marksheet_evaluation_statuses_component_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.ownerUserId],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_owner_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.verifiedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_verified_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.approvedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_approved_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.completedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_completed_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.rejectedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_rejected_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.reopenedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marksheet_evaluation_statuses_reopened_by_fk',
    }).onDelete('restrict'),
    check(
      'marksheet_evaluation_statuses_allowed_status',
      sql`${t.status} in ('DRAFT', 'SUBMITTED', 'APPROVED', 'COMPLETED', 'REJECTED')`,
    ),
  ],
);

export type MarksheetEvaluationStatus = typeof marksheetEvaluationStatuses.$inferSelect;

/**
 * One student's row inside a marksheet. Rows are created lazily and never
 * deleted, so a student's historical marks remain part of the record.
 */
export const studentMarks = pgTable(
  'student_marks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    marksSheetId: uuid('marks_sheet_id').notNull(),
    studentId: uuid('student_id').notNull(),
    status: markEntryStatusEnum('status').notNull().default('NOT_ENTERED'),
    totalObtained: numeric('total_obtained', { precision: 7, scale: 2 }),
    note: text('note'),
    lastUpdatedSource: marksEntrySourceEnum('last_updated_source'),
    enteredBy: uuid('entered_by'),
    enteredAt: timestamp('entered_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_marks_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('student_marks_sheet_student_uq').on(
      t.schoolId,
      t.marksSheetId,
      t.studentId,
    ),
    index('student_marks_sheet_status_idx').on(t.schoolId, t.marksSheetId, t.status),
    index('student_marks_sheet_student_idx').on(t.schoolId, t.marksSheetId, t.studentId),
    foreignKey({
      columns: [t.schoolId, t.marksSheetId],
      foreignColumns: [marksSheets.schoolId, marksSheets.id],
      name: 'student_marks_marksheet_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: 'student_marks_student_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.enteredBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'student_marks_entered_by_fk',
    }).onDelete('restrict'),
    check('student_marks_total_nonneg', sql`${t.totalObtained} is null or ${t.totalObtained} >= 0`),
    check(
      'student_marks_status_total_consistency',
      sql`(${t.status} = 'PRESENT' and ${t.totalObtained} is not null) or (${t.status} <> 'PRESENT' and ${t.totalObtained} is null)`,
    ),
    check('student_marks_note_len', sql`${t.note} is null or char_length(${t.note}) <= 500`),
  ],
);

export type StudentMark = typeof studentMarks.$inferSelect;
export type NewStudentMark = typeof studentMarks.$inferInsert;

/**
 * Component-level marks and attendance. The `validate_mark_component` trigger
 * enforces the component/config relationship and max bounds. NOT_ENTERED rows
 * may hold staged marks from a single-evaluation import; ABSENT/EXEMPTED rows cannot.
 */
export const studentMarkComponents = pgTable(
  'student_mark_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    studentMarkId: uuid('student_mark_id').notNull(),
    assessmentComponentId: uuid('assessment_component_id').notNull(),
    status: markEntryStatusEnum('status').notNull().default('NOT_ENTERED'),
    obtainedMarks: numeric('obtained_marks', { precision: 7, scale: 2 }),
    lastUpdatedSource: marksEntrySourceEnum('last_updated_source'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_mark_components_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('student_mark_components_mark_component_uq').on(
      t.schoolId,
      t.studentMarkId,
      t.assessmentComponentId,
    ),
    index('student_mark_components_mark_idx').on(t.schoolId, t.studentMarkId),
    index('student_mark_components_component_idx').on(t.schoolId, t.assessmentComponentId),
    foreignKey({
      columns: [t.schoolId, t.studentMarkId],
      foreignColumns: [studentMarks.schoolId, studentMarks.id],
      name: 'student_mark_components_student_mark_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.assessmentComponentId],
      foreignColumns: [assessmentComponents.schoolId, assessmentComponents.id],
      name: 'student_mark_components_assessment_component_fk',
    }).onDelete('restrict'),
    check(
      'student_mark_components_obtained_nonneg',
      sql`${t.obtainedMarks} is null or ${t.obtainedMarks} >= 0`,
    ),
  ],
);

export type StudentMarkComponent = typeof studentMarkComponents.$inferSelect;
export type NewStudentMarkComponent = typeof studentMarkComponents.$inferInsert;

/**
 * Per-user draft workspace for rapid/Excel/grid entry. Every authorized user
 * (teacher or school admin) has an independent draft for the same marksheet;
 * accepted marks live in student_marks and are shared by everyone. Only the
 * submitted draft is promoted into student_marks when School Admin accepts.
 */
export const studentMarkDrafts = pgTable(
  'student_mark_drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    marksSheetId: uuid('marks_sheet_id').notNull(),
    /** Owner of this private draft. Unique per (marksheet, student, owner). */
    ownerUserId: uuid('owner_user_id').notNull(),
    studentId: uuid('student_id').notNull(),
    status: markEntryStatusEnum('status').notNull().default('NOT_ENTERED'),
    totalObtained: numeric('total_obtained', { precision: 7, scale: 2 }),
    note: text('note'),
    lastUpdatedSource: marksEntrySourceEnum('last_updated_source'),
    enteredBy: uuid('entered_by'),
    enteredAt: timestamp('entered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_mark_drafts_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('student_mark_drafts_sheet_student_owner_uq').on(
      t.schoolId,
      t.marksSheetId,
      t.studentId,
      t.ownerUserId,
    ),
    index('student_mark_drafts_sheet_owner_status_idx').on(
      t.schoolId,
      t.marksSheetId,
      t.ownerUserId,
      t.status,
    ),
    foreignKey({
      columns: [t.schoolId, t.marksSheetId],
      foreignColumns: [marksSheets.schoolId, marksSheets.id],
      name: 'student_mark_drafts_marksheet_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: 'student_mark_drafts_student_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.ownerUserId],
      foreignColumns: [users.schoolId, users.id],
      name: 'student_mark_drafts_owner_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.enteredBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'student_mark_drafts_entered_by_fk',
    }).onDelete('restrict'),
    check('student_mark_drafts_total_nonneg', sql`${t.totalObtained} is null or ${t.totalObtained} >= 0`),
    check(
      'student_mark_drafts_status_total_consistency',
      sql`(${t.status} = 'PRESENT' and ${t.totalObtained} is not null) or (${t.status} <> 'PRESENT' and ${t.totalObtained} is null)`,
    ),
    check('student_mark_drafts_note_len', sql`${t.note} is null or char_length(${t.note}) <= 500`),
  ],
);

export type StudentMarkDraft = typeof studentMarkDrafts.$inferSelect;
export type NewStudentMarkDraft = typeof studentMarkDrafts.$inferInsert;

export const studentMarkComponentDrafts = pgTable(
  'student_mark_component_drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    // Exposed as studentMarkId so the draft table mirrors student_mark_components.
    studentMarkId: uuid('student_mark_draft_id').notNull(),
    assessmentComponentId: uuid('assessment_component_id').notNull(),
    status: markEntryStatusEnum('status').notNull().default('NOT_ENTERED'),
    obtainedMarks: numeric('obtained_marks', { precision: 7, scale: 2 }),
    lastUpdatedSource: marksEntrySourceEnum('last_updated_source'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('student_mark_component_drafts_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('student_mark_component_drafts_mark_component_uq').on(
      t.schoolId,
      t.studentMarkId,
      t.assessmentComponentId,
    ),
    index('student_mark_component_drafts_mark_idx').on(t.schoolId, t.studentMarkId),
    foreignKey({
      columns: [t.schoolId, t.studentMarkId],
      foreignColumns: [studentMarkDrafts.schoolId, studentMarkDrafts.id],
      name: 'student_mark_component_drafts_student_mark_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.assessmentComponentId],
      foreignColumns: [assessmentComponents.schoolId, assessmentComponents.id],
      name: 'student_mark_component_drafts_component_fk',
    }).onDelete('restrict'),
    check(
      'student_mark_component_drafts_obtained_nonneg',
      sql`${t.obtainedMarks} is null or ${t.obtainedMarks} >= 0`,
    ),
  ],
);

export type StudentMarkComponentDraft = typeof studentMarkComponentDrafts.$inferSelect;
export type NewStudentMarkComponentDraft = typeof studentMarkComponentDrafts.$inferInsert;

