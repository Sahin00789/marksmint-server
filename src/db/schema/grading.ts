import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordStatusEnum } from './enums.js';
import { schools } from './schools.js';
import { users } from './users.js';

/**
 * Versioned grading scheme. Editing a scheme referenced by a publication
 * creates a new row (`version + 1`, `supersedes_id`) and archives the old one.
 */
export const gradingSchemes = pgTable(
  'grading_schemes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1),
    supersedesId: uuid('supersedes_id'),
    isDefault: boolean('is_default').notNull().default(false),
    status: recordStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('grading_schemes_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('grading_schemes_name_version_uq').on(t.schoolId, t.name, t.version),
    uniqueIndex('grading_schemes_one_default_uq')
      .on(t.schoolId)
      .where(sql`${t.isDefault} and ${t.status} = 'ACTIVE'`),
    foreignKey({
      columns: [t.schoolId, t.supersedesId],
      foreignColumns: [t.schoolId, t.id],
      name: 'grading_schemes_supersedes_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'grading_schemes_created_by_fk',
    }).onDelete('restrict'),
    check('grading_schemes_version_positive', sql`${t.version} >= 1`),
  ],
);

export type GradingScheme = typeof gradingSchemes.$inferSelect;
export type NewGradingScheme = typeof gradingSchemes.$inferInsert;

/**
 * Percentage band inside a scheme. Bands are `[min, max)` except the top band,
 * which includes 100. Non-overlap is enforced by the hand-authored
 * `grading_scheme_bands_no_overlap` exclusion constraint (btree_gist).
 */
export const gradingSchemeBands = pgTable(
  'grading_scheme_bands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id').notNull(),
    gradingSchemeId: uuid('grading_scheme_id').notNull(),
    grade: text('grade').notNull(),
    minPercentage: numeric('min_percentage', { precision: 5, scale: 2 }).notNull(),
    maxPercentage: numeric('max_percentage', { precision: 5, scale: 2 }).notNull(),
    gradePoint: numeric('grade_point', { precision: 4, scale: 2 }),
    isPass: boolean('is_pass').notNull(),
    sortOrder: smallint('sort_order').notNull(),
  },
  (t) => [
    unique('grading_scheme_bands_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('grading_scheme_bands_scheme_grade_uq').on(
      t.schoolId,
      t.gradingSchemeId,
      t.grade,
    ),
    foreignKey({
      columns: [t.schoolId, t.gradingSchemeId],
      foreignColumns: [gradingSchemes.schoolId, gradingSchemes.id],
      name: 'grading_scheme_bands_scheme_fk',
    }).onDelete('restrict'),
    check(
      'grading_scheme_bands_range',
      sql`${t.minPercentage} >= 0 and ${t.maxPercentage} <= 100 and ${t.minPercentage} < ${t.maxPercentage}`,
    ),
    check('grading_scheme_bands_grade_len', sql`char_length(${t.grade}) between 1 and 8`),
  ],
);

export type GradingSchemeBand = typeof gradingSchemeBands.$inferSelect;
export type NewGradingSchemeBand = typeof gradingSchemeBands.$inferInsert;
