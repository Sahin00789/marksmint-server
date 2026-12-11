import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const classSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  level: z.number().int(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const classResponseSchema = z.object({ data: classSchema });
export const classListResponseSchema = z.object({ data: z.array(classSchema) });

export const listClassesQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  academicYearId: uuidSchema.optional(),
});

export const createClassBodySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    level: z.number().int().positive().max(32767),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict();

export const updateClassBodySchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    level: z.number().int().positive().max(32767).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict();

export const classIdParamsSchema = z.object({ id: uuidSchema });

export const classSubjectSchema = z.object({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  subjectName: z.string(),
  subjectCode: z.string(),
  subjectStatus: z.enum(['ACTIVE', 'ARCHIVED']),
  isOptional: z.boolean(),
  countInAggregate: z.boolean(),
  displayOrder: z.number().int(),
  examUsageCount: z.number().int(),
});
export const classSubjectResponseSchema = z.object({ data: classSubjectSchema });
export const classSubjectListResponseSchema = z.object({ data: z.array(classSubjectSchema) });

export const listClassSubjectsQuerySchema = z.object({ academicYearId: uuidSchema });

export const createClassSubjectBodySchema = z
  .object({
    academicYearId: uuidSchema,
    subjectId: uuidSchema,
    isOptional: z.boolean().optional(),
    countInAggregate: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(32767).optional(),
  })
  .strict();

export const updateClassSubjectBodySchema = z
  .object({
    isOptional: z.boolean().optional(),
    countInAggregate: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(32767).optional(),
  })
  .strict();

/**
 * Reconciles a class curriculum in one request: listed subjects are created or
 * updated, anything currently assigned but omitted is removed.
 */
export const saveClassSubjectsBodySchema = z
  .object({
    academicYearId: uuidSchema,
    subjects: z
      .array(
        z
          .object({
            subjectId: uuidSchema,
            isOptional: z.boolean().optional(),
            countInAggregate: z.boolean().optional(),
            displayOrder: z.number().int().min(0).max(32767).optional(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

export const classSubjectIdParamsSchema = z.object({ id: uuidSchema });
