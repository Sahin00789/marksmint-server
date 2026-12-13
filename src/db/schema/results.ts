import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  ForeignKeyBuilder,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type PgColumn,
  type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';
import { academicYears } from './academic-years.js';
import { classes, subjects } from './classes.js';
import {
  promotionOutcomeEnum,
  publicationStatusEnum,
  publicationTypeEnum,
  resultStatusEnum,
  snapshotVersionStatusEnum,
} from './enums.js';
import { examinations } from './examinations.js';
import { schools, type PublicDisclosure } from './schools.js';
import { students } from './students.js';
import { users } from './users.js';

/**
 * Stable identity of a released result. A publication is never hard-deleted;
 * unpublish/republish only changes its status and current version pointer.
 *
 * An EXAM_CLASS publication covers every class of the examination. Class-level
 * identity lives on snapshot rows and class summaries, not on the publication.
 */
export const resultPublications = pgTable(
  'result_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    academicYearId: uuid('academic_year_id').notNull(),
    publicationType: publicationTypeEnum('publication_type').notNull(),
    examinationId: uuid('examination_id'),
    classId: uuid('class_id'),
    status: publicationStatusEnum('status').notNull().default('UNPUBLISHED'),
    currentVersion: integer('current_version').notNull().default(0),
    currentSnapshotVersionId: uuid('current_snapshot_version_id'),
    accessPinHash: text('access_pin_hash'),
    staleSource: boolean('stale_source').notNull().default(false),
    staleDetectedAt: timestamp('stale_detected_at', { withTimezone: true }),
    staleReason: text('stale_reason'),
    firstPublishedAt: timestamp('first_published_at', { withTimezone: true }),
    lastPublishedAt: timestamp('last_published_at', { withTimezone: true }),
    lastUnpublishedAt: timestamp('last_unpublished_at', { withTimezone: true }),
    lastPublishedBy: uuid('last_published_by'),
    lastUnpublishedBy: uuid('last_unpublished_by'),
    lastUnpublishReason: text('last_unpublish_reason'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('result_publications_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('uq_publication_exam_class')
      .on(t.schoolId, t.academicYearId, t.examinationId)
      .where(sql`${t.publicationType} = 'EXAM_CLASS'`),
    uniqueIndex('uq_publication_overall_class')
      .on(t.schoolId, t.academicYearId, t.classId)
      .where(sql`${t.publicationType} = 'OVERALL_CLASS'`),
    index('result_publications_scope_idx').on(
      t.schoolId,
      t.academicYearId,
      t.publicationType,
      t.classId,
    ),
    index('result_publications_school_status_idx').on(t.schoolId, t.status),
    index('result_publications_stale_idx')
      .on(t.schoolId, t.publicationType)
      .where(sql`${t.staleSource}`),
    foreignKey({
      columns: [t.schoolId, t.academicYearId],
      foreignColumns: [academicYears.schoolId, academicYears.id],
      name: 'result_publications_academic_year_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.examinationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'result_publications_examination_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'result_publications_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_publications_created_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.lastPublishedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_publications_last_published_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.lastUnpublishedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_publications_last_unpublished_by_fk',
    }).onDelete('restrict'),
    // Deliberately lazy: `result_snapshot_versions` references this table, so a
    // direct `foreignKey()` would create a module cycle. The builder defers
    // column resolution until the schema has finished loading.
    new ForeignKeyBuilder(
      (): { name: string; columns: PgColumn[]; foreignColumns: PgColumn[] } => ({
        name: 'result_publications_current_snapshot_version_fk',
        columns: [t.schoolId, t.currentSnapshotVersionId],
        foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      }),
    ).onDelete('restrict'),
    check(
      'result_publications_scope_shape',
      sql`(${t.publicationType} = 'EXAM_CLASS' and ${t.examinationId} is not null) or (${t.publicationType} = 'OVERALL_CLASS' and ${t.examinationId} is null)`,
    ),
    check('result_publications_current_version_nonneg', sql`${t.currentVersion} >= 0`),
    check(
      'result_publications_published_pointer',
      sql`${t.status} = 'UNPUBLISHED' or ${t.currentSnapshotVersionId} is not null`,
    ),
    check(
      'result_publications_stale_reason_len',
      sql`${t.staleReason} is null or char_length(${t.staleReason}) <= 500`,
    ),
    check(
      'result_publications_unpublish_reason_len',
      sql`${t.lastUnpublishReason} is null or char_length(${t.lastUnpublishReason}) between 3 and 500`,
    ),
  ],
);

/**
 * One immutable release of a publication. Staging/ready rows are isolated from
 * the active row by partial unique indexes.
 */
export const resultSnapshotVersions = pgTable(
  'result_snapshot_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    publicationId: uuid('publication_id').notNull(),
    version: integer('version').notNull(),
    snapshotDataVersion: integer('snapshot_data_version').notNull().default(1),
    status: snapshotVersionStatusEnum('status').notNull().default('STAGING'),
    calculationConfig: jsonb('calculation_config').$type<Record<string, unknown>>().notNull(),
    gradingSnapshot: jsonb('grading_snapshot').$type<Record<string, unknown>>().notNull(),
    disclosureSnapshot: jsonb('disclosure_snapshot').$type<PublicDisclosure>().notNull(),
    sourceSnapshotReferences: jsonb('source_snapshot_references')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    totalStudents: integer('total_students').notNull().default(0),
    sourceRevision: text('source_revision').notNull(),
    checksum: text('checksum'),
    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
    generatedBy: uuid('generated_by').notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    activatedBy: uuid('activated_by'),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    retiredBy: uuid('retired_by'),
    snapshotRowsPurgedAt: timestamp('snapshot_rows_purged_at', { withTimezone: true }),
    failureCode: text('failure_code'),
    failureMessage: text('failure_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('result_snapshot_versions_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('result_snapshot_versions_publication_version_uq').on(
      t.publicationId,
      t.version,
    ),
    uniqueIndex('uq_snapshot_one_active')
      .on(t.publicationId)
      .where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex('uq_snapshot_one_in_flight')
      .on(t.publicationId)
      .where(sql`${t.status} in ('STAGING', 'READY')`),
    index('result_snapshot_versions_publication_idx').on(t.publicationId, t.version),
    foreignKey({
      columns: [t.schoolId, t.publicationId],
      foreignColumns: [resultPublications.schoolId, resultPublications.id],
      name: 'result_snapshot_versions_publication_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.generatedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_snapshot_versions_generated_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.activatedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_snapshot_versions_activated_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.retiredBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'result_snapshot_versions_retired_by_fk',
    }).onDelete('restrict'),
    check('result_snapshot_versions_version_positive', sql`${t.version} >= 1`),
    check('result_snapshot_versions_data_version_positive', sql`${t.snapshotDataVersion} >= 1`),
    check('result_snapshot_versions_total_students_nonneg', sql`${t.totalStudents} >= 0`),
    check(
      'result_snapshot_versions_checksum_shape',
      sql`${t.checksum} is null or ${t.checksum} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'result_snapshot_versions_source_revision_shape',
      sql`${t.sourceRevision} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'result_snapshot_versions_failure_message_len',
      sql`${t.failureMessage} is null or char_length(${t.failureMessage}) <= 500`,
    ),
  ],
);

/**
 * Frozen student result for one snapshot version. DOB and guardian data are
 * deliberately not stored here.
 */
export const publishedResultSnapshots = pgTable(
  'published_result_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    publicationId: uuid('publication_id').notNull(),
    snapshotVersionId: uuid('snapshot_version_id').notNull(),
    studentId: uuid('student_id').notNull(),
    classId: uuid('class_id').notNull(),
    studentName: text('student_name').notNull(),
    rollNumber: text('roll_number').notNull(),
    subjectResults: jsonb('subject_results').$type<unknown[]>().notNull(),
    examResults: jsonb('exam_results').$type<unknown[] | null>(),
    totalObtained: numeric('total_obtained', { precision: 9, scale: 2 }).notNull(),
    totalFull: numeric('total_full', { precision: 9, scale: 2 }).notNull(),
    percentage: numeric('percentage', { precision: 5, scale: 2 }).notNull(),
    percentageUnrounded: numeric('percentage_unrounded', { precision: 9, scale: 6 }).notNull(),
    grade: text('grade'),
    gradePoint: numeric('grade_point', { precision: 4, scale: 2 }),
    resultStatus: resultStatusEnum('result_status').notNull(),
    rank: integer('rank'),
    rankTied: boolean('rank_tied').notNull().default(false),
    includedSubjects: integer('included_subjects').notNull().default(0),
    absentSubjects: integer('absent_subjects').notNull().default(0),
    exemptedSubjects: integer('exempted_subjects').notNull().default(0),
    promotionStatus: promotionOutcomeEnum('promotion_status'),
    remarks: text('remarks'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('published_result_snapshots_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('published_result_snapshots_version_student_uq').on(
      t.schoolId,
      t.snapshotVersionId,
      t.studentId,
    ),
    index('published_result_snapshots_version_rank_idx').on(
      t.snapshotVersionId,
      t.classId,
      t.rank,
    ),
    index('published_result_snapshots_publication_student_idx').on(
      t.publicationId,
      t.studentId,
    ),
    index('published_result_snapshots_version_roll_idx').on(
      t.snapshotVersionId,
      t.rollNumber,
    ),
    foreignKey({
      columns: [t.schoolId, t.publicationId],
      foreignColumns: [resultPublications.schoolId, resultPublications.id],
      name: 'published_result_snapshots_publication_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.snapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'published_result_snapshots_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: 'published_result_snapshots_student_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'published_result_snapshots_class_fk',
    }).onDelete('restrict'),
    check('published_result_snapshots_student_name_len', sql`char_length(${t.studentName}) between 1 and 120`),
    check('published_result_snapshots_roll_len', sql`char_length(${t.rollNumber}) between 1 and 20`),
    check(
      'published_result_snapshots_totals',
      // A student who is absent (or exempt) in every subject has no aggregate
      // denominator; the calculator stores 0/0 for that row rather than
      // blocking the whole publication.
      sql`${t.totalObtained} >= 0 and ${t.totalFull} >= 0 and ${t.totalObtained} <= ${t.totalFull}`,
    ),
    check(
      'published_result_snapshots_percentage_range',
      sql`${t.percentage} >= 0 and ${t.percentage} <= 100`,
    ),
    check(
      'published_result_snapshots_rank_positive',
      sql`${t.rank} is null or ${t.rank} > 0`,
    ),
    check(
      'published_result_snapshots_counts_nonneg',
      sql`${t.includedSubjects} >= 0 and ${t.absentSubjects} >= 0 and ${t.exemptedSubjects} >= 0`,
    ),
    check(
      'published_result_snapshots_remarks_len',
      sql`${t.remarks} is null or char_length(${t.remarks}) <= 500`,
    ),
  ],
);

export const resultSnapshotClassSummaries = pgTable(
  'result_snapshot_class_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    snapshotVersionId: uuid('snapshot_version_id').notNull(),
    classId: uuid('class_id').notNull(),
    totalStudents: integer('total_students').notNull().default(0),
    appearedStudents: integer('appeared_students').notNull().default(0),
    passedStudents: integer('passed_students').notNull().default(0),
    failedStudents: integer('failed_students').notNull().default(0),
    absentStudents: integer('absent_students').notNull().default(0),
    promotedStudents: integer('promoted_students').notNull().default(0),
    retainedStudents: integer('retained_students').notNull().default(0),
    passPercentage: numeric('pass_percentage', { precision: 5, scale: 2 }),
    averagePercentage: numeric('average_percentage', { precision: 5, scale: 2 }),
    highestPercentage: numeric('highest_percentage', { precision: 5, scale: 2 }),
    lowestPercentage: numeric('lowest_percentage', { precision: 5, scale: 2 }),
    gradeDistribution: jsonb('grade_distribution')
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('result_snapshot_class_summaries_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('result_snapshot_class_summaries_version_class_uq').on(
      t.schoolId,
      t.snapshotVersionId,
      t.classId,
    ),
    foreignKey({
      columns: [t.schoolId, t.snapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'result_snapshot_class_summaries_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'result_snapshot_class_summaries_class_fk',
    }).onDelete('restrict'),
    check(
      'result_snapshot_class_summaries_counts_nonneg',
      sql`${t.totalStudents} >= 0 and ${t.appearedStudents} >= 0 and ${t.passedStudents} >= 0 and ${t.failedStudents} >= 0 and ${t.absentStudents} >= 0 and ${t.promotedStudents} >= 0 and ${t.retainedStudents} >= 0`,
    ),
  ],
);

export const resultSnapshotSubjectStatistics = pgTable(
  'result_snapshot_subject_statistics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    snapshotVersionId: uuid('snapshot_version_id').notNull(),
    classId: uuid('class_id').notNull(),
    publicationType: publicationTypeEnum('publication_type').notNull(),
    examinationId: uuid('examination_id'),
    subjectId: uuid('subject_id').notNull(),
    subjectName: text('subject_name').notNull(),
    fullMarks: numeric('full_marks', { precision: 9, scale: 2 }).notNull(),
    appearedCount: integer('appeared_count').notNull().default(0),
    passedCount: integer('passed_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    absentCount: integer('absent_count').notNull().default(0),
    exemptedCount: integer('exempted_count').notNull().default(0),
    averageObtained: numeric('average_obtained', { precision: 9, scale: 2 }),
    highestObtained: numeric('highest_obtained', { precision: 9, scale: 2 }),
    lowestObtained: numeric('lowest_obtained', { precision: 9, scale: 2 }),
    averagePercentage: numeric('average_percentage', { precision: 5, scale: 2 }),
    passPercentage: numeric('pass_percentage', { precision: 5, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('result_snapshot_subject_statistics_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('result_snapshot_subject_statistics_version_subject_uq').on(
      t.schoolId,
      t.snapshotVersionId,
      t.classId,
      t.subjectId,
    ),
    index('result_snapshot_subject_statistics_version_idx').on(
      t.snapshotVersionId,
      t.subjectId,
    ),
    foreignKey({
      columns: [t.schoolId, t.snapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'result_snapshot_subject_statistics_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.classId],
      foreignColumns: [classes.schoolId, classes.id],
      name: 'result_snapshot_subject_statistics_class_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.examinationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'result_snapshot_subject_statistics_exam_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.subjectId],
      foreignColumns: [subjects.schoolId, subjects.id],
      name: 'result_snapshot_subject_statistics_subject_fk',
    }).onDelete('restrict'),
    check('result_snapshot_subject_statistics_full_marks_positive', sql`${t.fullMarks} > 0`),
    check(
      'result_snapshot_subject_statistics_counts_nonneg',
      sql`${t.appearedCount} >= 0 and ${t.passedCount} >= 0 and ${t.failedCount} >= 0 and ${t.absentCount} >= 0 and ${t.exemptedCount} >= 0`,
    ),
  ],
);

export const resultDownloadTokens = pgTable(
  'result_download_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    publicationId: uuid('publication_id').notNull(),
    snapshotVersionId: uuid('snapshot_version_id').notNull(),
    publishedResultSnapshotId: uuid('published_result_snapshot_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('result_download_tokens_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('result_download_tokens_hash_uq').on(t.tokenHash),
    index('result_download_tokens_publication_active_idx').on(
      t.publicationId,
      t.expiresAt,
    ),
    foreignKey({
      columns: [t.schoolId, t.publicationId],
      foreignColumns: [resultPublications.schoolId, resultPublications.id],
      name: 'result_download_tokens_publication_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.snapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'result_download_tokens_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.publishedResultSnapshotId],
      foreignColumns: [publishedResultSnapshots.schoolId, publishedResultSnapshots.id],
      name: 'result_download_tokens_snapshot_fk',
    }).onDelete('restrict'),
    check(
      'result_download_tokens_hash_shape',
      sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export type ResultPublication = typeof resultPublications.$inferSelect;
export type NewResultPublication = typeof resultPublications.$inferInsert;
export type ResultSnapshotVersion = typeof resultSnapshotVersions.$inferSelect;
export type NewResultSnapshotVersion = typeof resultSnapshotVersions.$inferInsert;
export type PublishedResultSnapshot = typeof publishedResultSnapshots.$inferSelect;
export type NewPublishedResultSnapshot = typeof publishedResultSnapshots.$inferInsert;
export type ResultSnapshotClassSummary = typeof resultSnapshotClassSummaries.$inferSelect;
export type NewResultSnapshotClassSummary = typeof resultSnapshotClassSummaries.$inferInsert;
export type ResultSnapshotSubjectStatistic =
  typeof resultSnapshotSubjectStatistics.$inferSelect;
export type NewResultSnapshotSubjectStatistic =
  typeof resultSnapshotSubjectStatistics.$inferInsert;
export type ResultDownloadToken = typeof resultDownloadTokens.$inferSelect;
export type NewResultDownloadToken = typeof resultDownloadTokens.$inferInsert;
