import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { academicYearStatusEnum } from './enums.js';
import { schools } from './schools.js';
import { users } from './users.js';

/**
 * Reusable time window. Exactly one year per school may be `ACTIVE`; closing
 * a year never deletes or mutates student placement or marks.
 */
export const academicYears = pgTable(
  'academic_years',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    status: academicYearStatusEnum('status').notNull().default('PLANNED'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    activatedBy: uuid('activated_by'),
    closedBy: uuid('closed_by'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('academic_years_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('academic_years_name_uq').on(t.schoolId, t.name),
    uniqueIndex('academic_years_one_active_uq')
      .on(t.schoolId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index('academic_years_start_idx').on(t.schoolId, t.startDate),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'academic_years_created_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.activatedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'academic_years_activated_by_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.closedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'academic_years_closed_by_fk',
    }).onDelete('restrict'),
    check('academic_years_date_order', sql`${t.endDate} > ${t.startDate}`),
    check('academic_years_name_len', sql`char_length(${t.name}) between 4 and 40`),
  ],
);

export type AcademicYear = typeof academicYears.$inferSelect;
export type NewAcademicYear = typeof academicYears.$inferInsert;
