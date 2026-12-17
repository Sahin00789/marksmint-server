import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '../../shared/validation.js';

export const publicationTypeSchema = z.enum(['EXAM_CLASS', 'OVERALL_CLASS']);
export const publicationStatusSchema = z.enum(['UNPUBLISHED', 'PUBLISHED']);
export const publicResultTypeSchema = z.enum(['EXAM', 'OVERALL']);

const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const readinessQuerySchema = z
  .object({
    publicationType: publicationTypeSchema,
    academicYearId: uuidSchema,
    classId: uuidSchema.optional(),
    incompleteClassId: uuidSchema.optional(),
    examinationId: uuidSchema.optional(),
    overallPolicyId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .superRefine((value, ctx) => {
    if (value.publicationType === 'EXAM_CLASS' && !value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'An examination is required for EXAM_CLASS publications.',
      });
    }
    if (value.publicationType === 'OVERALL_CLASS' && value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'OVERALL_CLASS publications do not reference a single examination.',
      });
    }
  });

export const disclosureBodySchema = z
  .object({
    showSubjectMarks: z.boolean().optional(),
    showComponents: z.boolean().optional(),
    showGrade: z.boolean().optional(),
    showRank: z.boolean().optional(),
    showResultStatus: z.boolean().optional(),
    showPublicationDate: z.boolean().optional(),
    showSchoolLogo: z.boolean().optional(),
    notice: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const accessPinSchema = z
  .string()
  .regex(/^[A-Za-z0-9]{4,12}$/, 'Use 4 to 12 letters or digits.')
  .nullable()
  .optional();

export const publishBodySchema = z
  .object({
    publicationType: publicationTypeSchema,
    academicYearId: uuidSchema,
    classId: uuidSchema.optional(),
    examinationId: uuidSchema.optional(),
    accessPin: accessPinSchema,
    disclosure: disclosureBodySchema.optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.publicationType === 'EXAM_CLASS' && !value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'An examination is required for EXAM_CLASS publications.',
      });
    }
    if (value.publicationType === 'OVERALL_CLASS' && value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'OVERALL_CLASS publications do not reference a single examination.',
      });
    }
  });

export const unpublishBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const republishBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
  accessPin: accessPinSchema,
  disclosure: disclosureBodySchema.optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

export const publicationListQuerySchema = z
  .object({
    academicYearId: uuidSchema.optional(),
    publicationType: publicationTypeSchema.optional(),
    examinationId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    status: publicationStatusSchema.optional(),
    staleSource: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict();

export const publicationIdParamsSchema = z.object({ id: uuidSchema });

export const publicationVersionParamsSchema = z.object({
  id: uuidSchema,
  versionId: uuidSchema,
});

export const snapshotQuerySchema = pageQuerySchema.strict();

export const meritListQuerySchema = z.object({
  versionId: uuidSchema.optional(),
  filter: z.string().trim().max(60).optional(),
});

export const tabulationQuerySchema = z
  .object({
    versionId: uuidSchema.optional(),
    // Exam publications are exam-wide; the notice board still displays one
    // class at a time, so the snapshot rows (and their subject columns) must be
    // narrowed to the requested class.
    classId: uuidSchema.optional(),
  })
  .strict();

/** Live, class-wide result sheet for the teacher dashboard (all class subjects). */
export const classResultSheetQuerySchema = z
  .object({
    examinationId: uuidSchema,
    academicYearId: uuidSchema,
    classId: uuidSchema,
  })
  .strict();

export const publicDirectoryQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
});

export const publicOptionsQuerySchema = z.object({
  schoolId: uuidSchema,
});

export const publicLookupBodySchema = z
  .object({
    schoolId: uuidSchema,
    academicYearId: uuidSchema,
    resultType: publicResultTypeSchema,
    examinationId: uuidSchema.optional(),
    classId: uuidSchema,
    rollNumber: z.string().trim().min(1).max(20),
    dateOfBirth: dateOnlySchema,
    pin: z.string().trim().min(4).max(12).optional(),
    captchaToken: z.string().trim().max(4000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.resultType === 'EXAM' && !value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'An examination is required to look up an exam result.',
      });
    }
    if (value.resultType === 'OVERALL' && value.examinationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['examinationId'],
        message: 'Overall results do not reference a single examination.',
      });
    }
  });

export const downloadTokenParamsSchema = z.object({
  token: z.string().min(16).max(200),
});

export type ReadinessQuery = z.infer<typeof readinessQuerySchema>;

