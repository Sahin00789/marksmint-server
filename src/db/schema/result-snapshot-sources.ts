import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { examinations } from './examinations.js';
import { resultPublications, resultSnapshotVersions } from './results.js';

/**
 * Relational projection of `result_snapshot_versions.source_snapshot_references`
 * (`03_DATABASE.md` §5.33). One row per source exam release used by an overall
 * result. The frozen JSON remains inside the snapshot version; this table makes
 * dependency traversal and staleness detection cheap.
 */
export const resultSnapshotSources = pgTable(
  'result_snapshot_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    overallPublicationId: uuid('overall_publication_id').notNull(),
    overallSnapshotVersionId: uuid('overall_snapshot_version_id').notNull(),
    sourceExaminationId: uuid('source_examination_id').notNull(),
    sourcePublicationId: uuid('source_publication_id').notNull(),
    sourceSnapshotVersionId: uuid('source_snapshot_version_id').notNull(),
    sourceVersion: integer('source_version').notNull(),
    sourceChecksum: text('source_checksum').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('result_snapshot_sources_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('result_snapshot_sources_overall_exam_uq').on(
      t.schoolId,
      t.overallSnapshotVersionId,
      t.sourceExaminationId,
    ),
    index('result_snapshot_sources_source_version_idx').on(t.sourceSnapshotVersionId),
    index('result_snapshot_sources_source_publication_idx').on(t.sourcePublicationId),
    foreignKey({
      columns: [t.schoolId, t.overallPublicationId],
      foreignColumns: [resultPublications.schoolId, resultPublications.id],
      name: 'result_snapshot_sources_overall_publication_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.overallSnapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'result_snapshot_sources_overall_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.sourceExaminationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'result_snapshot_sources_source_examination_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.sourcePublicationId],
      foreignColumns: [resultPublications.schoolId, resultPublications.id],
      name: 'result_snapshot_sources_source_publication_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.sourceSnapshotVersionId],
      foreignColumns: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      name: 'result_snapshot_sources_source_version_fk',
    }).onDelete('restrict'),
    check('result_snapshot_sources_source_version_positive', sql`${t.sourceVersion} >= 1`),
    check(
      'result_snapshot_sources_checksum_shape',
      sql`${t.sourceChecksum} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export type ResultSnapshotSource = typeof resultSnapshotSources.$inferSelect;
export type NewResultSnapshotSource = typeof resultSnapshotSources.$inferInsert;
