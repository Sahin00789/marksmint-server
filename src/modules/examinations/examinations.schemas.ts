import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '../../shared/validation.js';

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm (24-hour).');
const optionalDateOnlySchema = dateOnlySchema.or(z.literal(''));
const optionalTimeSchema = timeSchema.or(z.literal(''));

export const examinationStatusSchema = z.enum(['UNLOCKED', 'LOCKED']);

/** Print/display order within one academic year; backed by a smallint column. */
export const sequenceNumberSchema = z.number().int().min(1).max(32767);

const moneySchema = z
  .number()
  .finite()
  .min(0)
  .max(99999)
  .refine(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    'Use at most two decimal places.',
  );

const positiveMoneySchema = moneySchema.refine((value) => value > 0, 'Must be greater than zero.');

// v1 supports WRITTEN and ORAL only. PRACTICAL/PROJECT can be appended later.
export const examEvaluationTypeSchema = z.enum(['WRITTEN', 'ORAL']);

/** The exam only decides which evaluation types are enabled. */
export const examEvaluationInputSchema = z.object({
  type: examEvaluationTypeSchema,
});

export const examEvaluationsInputSchema = z
  .array(examEvaluationInputSchema)
  .min(1, 'Turn on at least one evaluation type.')
  .max(4, 'Select at most four evaluation types.')
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.type)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'type'],
          message: 'Each evaluation type may only be added once.',
        });
      }
      seen.add(item.type);
    }
  });

/** Full marks and schedule for one evaluation type of one class subject. */
export const subjectEvaluationInputSchema = z
  .object({
    type: examEvaluationTypeSchema,
    fullMarks: positiveMoneySchema,
    examDate: optionalDateOnlySchema,
    startTime: optionalTimeSchema,
    endTime: optionalTimeSchema,
    marksEntryDeadline: z.string().datetime().nullable().or(z.literal('')).optional(),
  })
  .refine(
    (item) => {
      const filled = [item.examDate, item.startTime, item.endTime].filter(Boolean).length;
      return filled === 0 || filled === 3;
    },
    {
      path: ['examDate'],
      message: 'Provide the date, start time and end time together.',
    },
  )
  .refine((item) => !item.startTime || !item.endTime || item.endTime > item.startTime, {
    path: ['endTime'],
    message: 'End time must be after the start time.',
  });

export const subjectEvaluationsInputSchema = z
  .array(subjectEvaluationInputSchema)
  .min(1, 'Add at least one evaluation type for this subject.')
  .max(4, 'Select at most four evaluation types.')
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.type)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'type'],
          message: 'Each evaluation type may only be added once.',
        });
      }
      seen.add(item.type);
    }
  });

export const examListQuerySchema = z.object({
  academicYearId: uuidSchema.optional(),
  classId: uuidSchema.optional(),
  status: examinationStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
});

export const createExamBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  academicYearId: uuidSchema,
  sequenceNumber: sequenceNumberSchema,
  description: z.string().trim().max(1000).nullable().optional(),
  evaluations: examEvaluationsInputSchema,
  classIds: z.array(uuidSchema).max(100).default([]),
});

export const updateExamBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    sequenceNumber: sequenceNumberSchema.optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    evaluations: examEvaluationsInputSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');

export const deleteExamBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const deleteExamResponseSchema = z.object({
  data: z.object({ id: uuidSchema }),
});

export const addClassBodySchema = z.object({
  classId: uuidSchema,
});

/** Adds many classes to an examination in one request. */
export const addClassesBatchBodySchema = z
  .object({
    classIds: z.array(uuidSchema).min(1).max(100),
  })
  .strict();

export const componentInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(['THEORY', 'PRACTICAL', 'INTERNAL', 'TOTAL', 'OTHER', 'WRITTEN', 'ORAL']),
  maxMarks: positiveMoneySchema,
  displayOrder: z.number().int().min(0).max(1000).optional(),
});

/**
 * A subject is created with one evaluation row per enabled exam type. Subject
 * full marks are the sum of those rows; pass/fail uses the grading scheme.
 */
export const createSubjectConfigBodySchema = z.object({
  subjectId: uuidSchema,
  evaluations: subjectEvaluationsInputSchema,
  gradingSchemeId: uuidSchema,
  isOptional: z.boolean().optional(),
  displayOrder: z.number().int().min(0).max(1000).optional(),
  assignedTeacherId: uuidSchema.nullable().optional(),
  status: z.enum(['DRAFT', 'ACTIVE']).optional(),
});

/** Creates subject configurations across one or more exam classes at once. */
export const createSubjectConfigsBatchBodySchema = z
  .object({
    configs: z
      .array(createSubjectConfigBodySchema.extend({ classConfigId: uuidSchema }).strict())
      .min(1)
      .max(500),
  })
  .strict();

export const deleteSubjectConfigsBatchBodySchema = z
  .object({
    ids: z.array(uuidSchema).min(1).max(500),
  })
  .strict();

export const evaluationDeadlineInputSchema = z.object({
  type: examEvaluationTypeSchema,
  marksEntryDeadline: z.string().datetime().nullable(),
});

export const updateEvaluationDeadlinesBodySchema = z.object({
  evaluations: z.array(evaluationDeadlineInputSchema).min(1, 'Provide at least one evaluation.'),
});

export const updateSubjectConfigBodySchema = z
  .object({
    evaluations: subjectEvaluationsInputSchema.optional(),
    gradingSchemeId: uuidSchema.optional(),
    isOptional: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(1000).optional(),
    assignedTeacherId: uuidSchema.nullable().optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');

export const addExamTeacherBodySchema = z.object({
  teacherId: uuidSchema,
});

/** Start/end dates are derived from the assessment schedule (year as fallback). */
export const examSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  academicYearId: z.string(),
  academicYearName: z.string(),
  sequenceNumber: z.number().int(),
  startDate: z.string(),
  endDate: z.string(),
  description: z.string().nullable(),
  evaluations: z.array(examEvaluationInputSchema),
  status: examinationStatusSchema,
  classCount: z.number(),
  subjectCount: z.number(),
  marksheetCount: z.number(),
  verifiedCount: z.number(),
  classes: z.array(
    z.object({
      id: z.string(),
      classId: z.string(),
      className: z.string(),
      classLevel: z.number(),
      subjects: z.array(
        z.object({
          id: z.string(),
          subjectId: z.string(),
          subjectName: z.string(),
          subjectCode: z.string().nullable(),
          assignedTeacherId: z.string().nullable(),
          assignedTeacherName: z.string().nullable(),
          evaluations: z.array(subjectEvaluationInputSchema),
        }),
      ),
    }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const examListResponseSchema = z.object({
  data: z.array(examSummarySchema),
});

export const examDetailResponseSchema = z.object({ data: z.any() });
export const examProgressResponseSchema = z.object({ data: z.any() });
export const examPreviewResponseSchema = z.object({ data: z.any() });

export type CreateExamInput = z.infer<typeof createExamBodySchema>;
export type UpdateExamInput = z.infer<typeof updateExamBodySchema>;
export type ExamEvaluationInput = z.infer<typeof examEvaluationInputSchema>;
export type SubjectEvaluationInput = z.infer<typeof subjectEvaluationInputSchema>;
export type CreateSubjectConfigInput = z.infer<typeof createSubjectConfigBodySchema>;
export type UpdateSubjectConfigInput = z.infer<typeof updateSubjectConfigBodySchema>;
export type UpdateEvaluationDeadlinesInput = z.infer<typeof updateEvaluationDeadlinesBodySchema>;
