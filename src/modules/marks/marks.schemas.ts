import { z } from 'zod';
import { MAX_BULK_IMPORT_ROWS, bulkImportResultSchema } from '../../shared/bulk-import.js';
import { uuidSchema } from '../../shared/validation.js';

export const markStatusSchema = z.enum([
  'DRAFT',
  'SUBMITTED',
  'VERIFIED',
  'REJECTED',
  'PUBLISHED',
  'APPROVED',
  'COMPLETED',
]);

const marksValueSchema = z
  .number()
  .finite()
  .min(0)
  .max(99999)
  .refine(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    'Use at most two decimal places.',
  );

export const markListQuerySchema = z.object({
  examinationId: uuidSchema.optional(),
  academicYearId: uuidSchema.optional(),
  classId: uuidSchema.optional(),
  subjectId: uuidSchema.optional(),
  status: markStatusSchema.optional(),
  mine: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

export const componentStatusSchema = z.enum(['NOT_ENTERED', 'PRESENT', 'ABSENT', 'EXEMPTED']);

export const assessmentComponentTypeSchema = z.enum([
  'THEORY',
  'PRACTICAL',
  'INTERNAL',
  'TOTAL',
  'OTHER',
  'WRITTEN',
  'ORAL',
]);

export const entryInputSchema = z.object({
  // Accept real draft/mark IDs and virtual IDs for not-yet-materialized draft rows.
  studentMarkId: z.union([
    uuidSchema,
    z.string().regex(/^missing-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  ]),
  status: z.enum(['PRESENT', 'ABSENT', 'EXEMPTED']).optional(),
  components: z
    .array(
      z.object({
        componentId: uuidSchema,
        obtainedMarks: marksValueSchema.nullable(),
        status: componentStatusSchema.optional(),
      }),
    )
    .max(20),
  note: z.string().trim().max(500).nullable().optional(),
});

/** Where a marks edit came from. Defaults to GRID for older callers. */
export const marksEntrySourceSchema = z.enum(['RAPID', 'EXCEL', 'GRID']);
export type MarksEntrySource = z.infer<typeof marksEntrySourceSchema>;

export const updateEntriesBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
  entries: z.array(entryInputSchema).min(1).max(200),
  source: marksEntrySourceSchema.default('GRID'),
  partial: z.boolean().optional(),
});

export const versionBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
});

/** Lifecycle actions may target one evaluation of a combined marksheet. */
export const evaluationActionBodySchema = versionBodySchema.extend({
  componentId: uuidSchema.optional(),
});

/** Submission may target one evaluation of a combined marksheet. */
export const submitBodySchema = evaluationActionBodySchema;

/** Approval completes an evaluation by default; callers can defer completion. */
export const verifyBodySchema = evaluationActionBodySchema.extend({
  complete: z.boolean().optional(),
});

export const completeBodySchema = evaluationActionBodySchema;

export const entryWindowBodySchema = z.object({
  marksEntryEndAt: z.string().datetime().nullable(),
});

export const rejectBodySchema = evaluationActionBodySchema.extend({
  reason: z.string().trim().min(3).max(500),
});

export const reopenBodySchema = evaluationActionBodySchema.extend({
  reason: z.string().trim().min(3).max(500),
});

export const correctBodySchema = evaluationActionBodySchema.extend({
  reason: z.string().trim().min(3).max(500),
  entries: z.array(entryInputSchema).min(1).max(200),
});

/** Lightweight update request: a reason plus the proposed marks for a locked sheet. */
export const createUpdateRequestBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
  entries: z.array(entryInputSchema).min(1).max(200),
});

export const decideUpdateRequestBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
  note: z.string().trim().max(500).optional().nullable(),
});

export const rejectUpdateRequestBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
});

export const markListItemSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: markStatusSchema,
  examId: z.string(),
  examName: z.string(),
  examStatus: z.enum(['UNLOCKED', 'LOCKED']),
  academicYearId: z.string(),
  academicYearName: z.string(),
  classId: z.string(),
  className: z.string(),
  subjectId: z.string(),
  subjectName: z.string(),
  teacherName: z.string().nullable(),
  fullMarks: z.number(),
  evaluation: z
    .object({
      id: z.string(),
      name: z.string(),
      type: assessmentComponentTypeSchema,
      maxMarks: z.number(),
      marksEntryDeadline: z.string().datetime().nullable(),
      status: markStatusSchema,
    })
    .nullable(),
  evaluationCompletion: z.number().min(0).max(100),
  evaluationCounts: z.object({
    present: z.number(),
    absent: z.number(),
    exempted: z.number(),
    missing: z.number(),
    total: z.number(),
  }),
  evaluations: z.array(
    z.object({
      componentId: z.string(),
      name: z.string(),
      type: assessmentComponentTypeSchema,
      maxMarks: z.number(),
      marksEntryDeadline: z.string().datetime().nullable(),
      status: markStatusSchema,
      completion: z.number().min(0).max(100),
      counts: z.object({
        present: z.number(),
        absent: z.number(),
        exempted: z.number(),
        missing: z.number(),
        total: z.number(),
      }),
    }),
  ),
  schedule: z
    .object({
      examDate: z.string(),
      startTime: z.string().nullable(),
      endTime: z.string().nullable(),
    })
    .nullable(),
  marksEntryWindow: z.object({
    opensAt: z.string().nullable(),
    closesAt: z.string().nullable(),
  }),
  totalStudents: z.number(),
  enteredCount: z.number(),
  absentCount: z.number(),
  exemptedCount: z.number(),
  notEnteredCount: z.number(),
  hasMarks: z.boolean(),
  marksEntryEndAt: z.string().nullable(),
  lastModifiedAt: z.string().nullable(),
  updatedAt: z.string(),
});

export const markListResponseSchema = z.object({
  data: z.array(markListItemSchema),
  meta: z.object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    totalPages: z.number(),
  }),
});

export const markDetailResponseSchema = z.object({ data: z.any() });
export const markMutationResponseSchema = z.object({ data: z.any() });

export type EntryInput = z.infer<typeof entryInputSchema>;
export type UpdateEntriesInput = z.infer<typeof updateEntriesBodySchema>;
export type CorrectInput = z.infer<typeof correctBodySchema>;

/* ------------------------------------------------------------------ */
/* Spreadsheet import (rows parsed by the browser)                      */
/* ------------------------------------------------------------------ */

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal(''), z.null()])
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value));

const optionalRollNumber = z
  .union([
    z
      .string()
      .trim()
      .max(20)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/, 'Use letters, numbers, dots, dashes or underscores.'),
    z.literal(''),
    z.null(),
  ])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

export const marksImportRowSchema = z
  .object({
    sourceRow: z.number().int().min(2).max(1_000_000).optional(),
    rollNumber: optionalRollNumber,
    studentName: z.string().trim().min(2).max(120),
    status: z.enum(['PRESENT', 'ABSENT', 'EXEMPTED']),
    components: z
      .array(
        z
          .object({
            componentId: uuidSchema,
            obtainedMarks: marksValueSchema.nullable(),
          })
          .strict(),
      )
      .max(50),
    note: optionalText(500),
  })
  .strict();

export type MarksImportRow = z.infer<typeof marksImportRowSchema>;

export const marksImportBodySchema = z
  .object({
    originalFilename: z.string().trim().max(255).optional(),
    /** True when the sheet only carries one evaluation/column of the subject; required for teachers. */
    partial: z.boolean().optional(),
    rows: z.array(z.unknown()).min(1).max(MAX_BULK_IMPORT_ROWS),
  })
  .strict();

export type MarksImportBody = z.infer<typeof marksImportBodySchema>;

export const marksImportResponseSchema = z.object({ data: bulkImportResultSchema });
