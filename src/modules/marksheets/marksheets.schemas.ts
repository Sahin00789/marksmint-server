import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const printableQuerySchema = z.object({
  examinationId: uuidSchema.optional(),
  academicYearId: uuidSchema.optional(),
  classId: uuidSchema,
});

export const printableResponseSchema = z.object({ data: z.any() });
