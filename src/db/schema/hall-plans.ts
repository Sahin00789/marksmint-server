import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { hallGenderPolicyEnum } from './enums.js';
import { examinations } from './examinations.js';
import { schools } from './schools.js';
import { users } from './users.js';

/** Per-examination room configuration used to lay out the hall plan. */
export const examHallRooms = pgTable(
  'exam_hall_rooms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'restrict' }),
    examinationId: uuid('examination_id').notNull(),
    name: text('name').notNull(),
    /** One entry per column; each entry is that column's bench count. */
    columnBenches: jsonb('column_benches')
      .$type<number[]>()
      .notNull()
      .default(sql`'[1]'::jsonb`),
    allowedClassIds: jsonb('allowed_class_ids')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    genderPolicy: hallGenderPolicyEnum('gender_policy').notNull().default('BOTH'),
    seatsPerBench: integer('seats_per_bench').notNull().default(2),
    avoidSameClassAdjacent: boolean('avoid_same_class_adjacent').notNull().default(true),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('exam_hall_rooms_school_id_id_uq').on(t.schoolId, t.id),
    uniqueIndex('exam_hall_rooms_name_uq').on(t.schoolId, t.examinationId, t.name),
    index('exam_hall_rooms_exam_idx').on(t.schoolId, t.examinationId),
    foreignKey({
      columns: [t.schoolId, t.examinationId],
      foreignColumns: [examinations.schoolId, examinations.id],
      name: 'exam_hall_rooms_exam_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.schoolId, t.createdBy],
      foreignColumns: [users.schoolId, users.id],
      name: 'exam_hall_rooms_created_by_fk',
    }).onDelete('restrict'),
    check(
      'exam_hall_rooms_columns_positive',
      sql`jsonb_array_length(${t.columnBenches}) between 1 and 20`,
    ),
    check('exam_hall_rooms_seats_positive', sql`${t.seatsPerBench} > 0`),
  ],
);

export type ExamHallRoom = typeof examHallRooms.$inferSelect;
export type NewExamHallRoom = typeof examHallRooms.$inferInsert;
