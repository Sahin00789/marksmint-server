import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const teacherSchema = z.object({
  id: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  teacherCode: z.string().nullable(),
  address: z.string().nullable(),
  qualification: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']),
  emailVerifiedAt: z.string().nullable(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const teacherResponseSchema = z.object({ data: teacherSchema });
export const teacherListResponseSchema = z.object({
  data: z.array(teacherSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const listTeachersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

export const createTeacherBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(200),
    phone: z.string().trim().regex(/^\+?[0-9 -]{6,20}$/).nullable().optional(),
    teacherCode: z.string().trim().min(1).max(40).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    qualification: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export const updateTeacherBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().regex(/^\+?[0-9 -]{6,20}$/).nullable().optional(),
    teacherCode: z.string().trim().min(1).max(40).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    qualification: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export const teacherIdParamsSchema = z.object({ id: uuidSchema });

export const teacherReasonBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

export const createTeacherResponseSchema = z.object({
  data: z.object({
    id: z.string().uuid(),
    status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']),
    createdAt: z.string(),
  }),
});

export const teacherAssignmentSummarySchema = z.object({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  isActive: z.boolean(),
});

export const teacherDetailSchema = teacherSchema.extend({
  activeSessions: z.number().int(),
  assignments: z.array(teacherAssignmentSummarySchema),
});

export const teacherDetailResponseSchema = z.object({ data: teacherDetailSchema });

export const teacherAssignmentsQuerySchema = z.object({
  academicYearId: uuidSchema.optional(),
});

export const teacherAssignmentsResponseSchema = z.object({
  data: z.object({
    subjectAssignments: z.array(teacherAssignmentSummarySchema),
  }),
});
