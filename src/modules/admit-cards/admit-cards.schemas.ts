import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

/** Exam + class is the only identity an admit-card document needs. */
export const admitCardSelectionQuerySchema = z.object({
  examinationId: uuidSchema,
  classId: uuidSchema,
});

export const admitCardClassSchema = z.object({
  classId: z.string().uuid(),
  className: z.string(),
  classLevel: z.number(),
  subjectCount: z.number().int(),
});

export const admitCardClassListResponseSchema = z.object({
  data: z.array(admitCardClassSchema),
});

/** The composed read model is intentionally open: it mirrors the exam detail payload. */
export const admitCardBundleResponseSchema = z.object({ data: z.any() });
