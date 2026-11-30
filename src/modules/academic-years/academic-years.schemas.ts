import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '../../shared/validation.js';

export const academicYearSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  status: z.enum(['PLANNED', 'ACTIVE', 'CLOSED']),
  activatedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const academicYearResponseSchema = z.object({ data: academicYearSchema });
export const academicYearListResponseSchema = z.object({ data: z.array(academicYearSchema) });

export const createAcademicYearBodySchema = z
  .object({
    name: z.string().trim().min(4).max(40),
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    status: z.enum(['PLANNED', 'ACTIVE']).optional(),
  })
  .strict();

export const updateAcademicYearBodySchema = z
  .object({
    name: z.string().trim().min(4).max(40).optional(),
    startDate: dateOnlySchema.optional(),
    endDate: dateOnlySchema.optional(),
  })
  .strict();

export const activateAcademicYearBodySchema = z
  .object({
    closeCurrent: z.boolean().optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const closeAcademicYearBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

export const deleteAcademicYearBodySchema = z
  .object({ name: z.string().trim().min(1).max(40) })
  .strict();

export const deleteAcademicYearResponseSchema = z.object({
  data: z.object({ id: z.string().uuid() }),
});

export const academicYearIdParamsSchema = z.object({ id: uuidSchema });
export const promotionFromParamsSchema = z.object({ fromId: uuidSchema });

export const promotionPreviewBodySchema = z
  .object({ toAcademicYearId: uuidSchema })
  .strict();

export const promotionDecisionSchema = z
  .object({
    studentId: uuidSchema,
    action: z.enum(['PROMOTE', 'RETAIN', 'SKIP']),
    toClassId: uuidSchema.optional(),
    rollNumber: z.string().trim().min(1).max(20).optional(),
  })
  .strict();

export const promotionCommitBodySchema = z
  .object({
    toAcademicYearId: uuidSchema,
    reason: z.string().trim().min(3).max(500),
    decisions: z.array(promotionDecisionSchema).max(2000),
  })
  .strict();

export const promotionPreviewResponseSchema = z.object({
  data: z.object({
    students: z.array(
      z.object({
        studentId: z.string().uuid(),
        fullName: z.string(),
        currentClassId: z.string().uuid(),
        currentRollNumber: z.string().nullable(),
        proposedClassId: z.string().uuid().nullable(),
        proposedRollNumber: z.string().nullable(),
        action: z.enum(['PROMOTE', 'RETAIN', 'SKIP']),
        eligible: z.boolean(),
        blockedReason: z.string().optional(),
      }),
    ),
    summary: z.object({
      total: z.number().int(),
      promote: z.number().int(),
      retain: z.number().int(),
      skip: z.number().int(),
      blocked: z.number().int(),
    }),
  }),
});

export const promotionCommitResponseSchema = z.object({
  data: z.object({
    placedStudents: z.number().int(),
    skipped: z.number().int(),
  }),
});

export type CreateAcademicYearInput = z.infer<typeof createAcademicYearBodySchema>;
export type UpdateAcademicYearInput = z.infer<typeof updateAcademicYearBodySchema>;
export type PromotionCommitInput = z.infer<typeof promotionCommitBodySchema>;
