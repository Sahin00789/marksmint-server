import { boolean, foreignKey, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { schools, type PublicDisclosure } from './schools.js';
import { users } from './users.js';

/**
 * One settings row per school. Defaults are created in the same transaction as
 * the school and its first admin (`03_DATABASE.md` §10).
 */
export const schoolSettings = pgTable(
  'school_settings',
  {
    schoolId: uuid('school_id')
      .primaryKey()
      .references(() => schools.id, { onDelete: 'restrict' }),
    publicDisclosure: jsonb('public_disclosure').$type<PublicDisclosure>().notNull(),
    allowTeacherMarksImport: boolean('allow_teacher_marks_import').notNull().default(false),
    publicResultsEnabled: boolean('public_results_enabled').notNull().default(false),
    marksAutosaveEnabled: boolean('marks_autosave_enabled').notNull().default(true),
    updatedBy: uuid('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.updatedBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'school_settings_updated_by_fk',
    }).onDelete('restrict'),
  ],
);

export type SchoolSettings = typeof schoolSettings.$inferSelect;
export type NewSchoolSettings = typeof schoolSettings.$inferInsert;
