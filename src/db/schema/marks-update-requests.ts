import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { marksSheets } from './examinations.js';
import { markUpdateRequestStatusEnum } from './enums.js';
import { users } from './users.js';

export type MarksComponentStatus = 'NOT_ENTERED' | 'PRESENT' | 'ABSENT' | 'EXEMPTED';
export type MarksEntryComponentStatus = MarksComponentStatus;

/** Snapshot of a student mark before a proposed correction is applied. */
export interface ProposedMarksBefore {
  status: string;
  totalObtained: number | null;
  note: string | null;
  components: Array<{
    componentId: string;
    obtainedMarks: number | null;
    status?: MarksComponentStatus;
  }>;
}

/** Proposed marks carried by an update request. Validated again when accepted. */
export interface ProposedMarksEntry {
  studentMarkId: string;
  status?: 'PRESENT' | 'ABSENT' | 'EXEMPTED';
  components: Array<{
    componentId: string;
    obtainedMarks: number | null;
    status?: MarksEntryComponentStatus;
  }>;
  note?: string | null;
  /** Captured at submission so reviewers can show an accurate before/after table. */
  before?: ProposedMarksBefore | null;
}

/**
 * Lightweight request to change marks on a locked marksheet. The requester and
 * the admin who processes it are recorded in separate columns, including when
 * the same School Admin submits and accepts the request.
 */
export const marksUpdateRequests = pgTable(
  'marks_update_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    marksheetId: uuid('marksheet_id').notNull(),
    version: integer('version').notNull().default(1),
    requestedBy: uuid('requested_by').notNull(),
    reason: text('reason').notNull(),
    proposedEntries: jsonb('proposed_entries').$type<ProposedMarksEntry[]>().notNull(),
    status: markUpdateRequestStatusEnum('status').notNull().default('SUBMITTED'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    processedBy: uuid('processed_by'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    processingNote: text('processing_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('marks_update_requests_school_id_id_uq').on(t.schoolId, t.id),
    index('marks_update_requests_sheet_status_idx').on(t.schoolId, t.marksheetId, t.status, t.submittedAt),
    foreignKey({
      columns: [t.schoolId, t.marksheetId],
      foreignColumns: [marksSheets.schoolId, marksSheets.id],
      name: 'marks_update_requests_marksheet_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.requestedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_update_requests_requested_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.processedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'marks_update_requests_processed_by_fk',
    }).onDelete('restrict'),
    check('marks_update_requests_reason_len', sql`char_length(${t.reason}) between 3 and 500`),
    check('marks_update_requests_version_positive', sql`${t.version} >= 1`),
  ],
);

export type MarksUpdateRequest = typeof marksUpdateRequests.$inferSelect;
export type NewMarksUpdateRequest = typeof marksUpdateRequests.$inferInsert;
