import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const subjectAssignmentSchema = z.object({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  teacherId: z.string().uuid(),
  teacherName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  subjectId: z.string().uuid(),
  subjectName: z.string(),
  isActive: z.boolean(),
  assignedAt: z.string(),
  revokedAt: z.string().nullable(),
  revokedReason: z.string().nullable(),
});

export const subjectAssignmentListResponseSchema = z.object({
  data: z.array(subjectAssignmentSchema),
});

export const subjectAssignmentResponseSchema = z.object({ data: subjectAssignmentSchema });

export const listSubjectAssignmentsQuerySchema = z.object({
  teacherId: uuidSchema.optional(),
  classId: uuidSchema.optional(),
  subjectId: uuidSchema.optional(),
  academicYearId: uuidSchema.optional(),
  isActive: z.enum(['true', 'false']).optional(),
});

export const createSubjectAssignmentBodySchema = z
  .object({
    academicYearId: uuidSchema,
    teacherId: uuidSchema,
    classId: uuidSchema,
    subjectId: uuidSchema,
  })
  .strict();

export const assignmentIdParamsSchema = z.object({ id: uuidSchema });

export const revokeAssignmentBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500).optional() })
  .strict();
