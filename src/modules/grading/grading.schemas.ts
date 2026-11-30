import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

const percentage = z
  .number()
  .min(0)
  .max(100)
  .refine((value) => Math.round(value * 100) === value * 100, 'Use at most two decimals.');

export const bandSchema = z
  .object({
    grade: z.string().trim().min(1).max(8),
    minPercentage: percentage,
    maxPercentage: percentage,
    gradePoint: z.number().min(0).max(99.99).nullable().optional(),
    isPass: z.boolean(),
    sortOrder: z.number().int().min(0).max(32767),
  })
  .strict();

export const gradingSchemeBandSchema = z.object({
  id: z.string().uuid(),
  grade: z.string(),
  minPercentage: z.string(),
  maxPercentage: z.string(),
  gradePoint: z.string().nullable(),
  isPass: z.boolean(),
  sortOrder: z.number().int(),
});

export const gradingSchemeSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  version: z.number().int(),
  supersedesId: z.string().uuid().nullable(),
  isDefault: z.boolean(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  createdAt: z.string(),
  updatedAt: z.string(),
  bands: z.array(gradingSchemeBandSchema).optional(),
});

export const gradingSchemeResponseSchema = z.object({ data: gradingSchemeSchema });
export const gradingSchemeListResponseSchema = z.object({
  data: z.array(gradingSchemeSchema),
});

export const listGradingSchemesQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
});

export const createGradingSchemeBodySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    isDefault: z.boolean().optional(),
    bands: z.array(bandSchema).min(1).max(30),
  })
  .strict();

export const updateGradingSchemeBodySchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    isDefault: z.boolean().optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    bands: z.array(bandSchema).min(1).max(30).optional(),
  })
  .strict();

export const gradingSchemeIdParamsSchema = z.object({ id: uuidSchema });
