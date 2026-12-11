import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const coScholasticActivitySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const coScholasticActivityResponseSchema = z.object({
  data: coScholasticActivitySchema,
});
export const coScholasticActivityListResponseSchema = z.object({
  data: z.array(coScholasticActivitySchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const listCoScholasticActivitiesQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

export const createCoScholasticActivityBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    code: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .transform((value) => value.toUpperCase()),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict();

export const updateCoScholasticActivityBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    code: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .transform((value) => value.toUpperCase())
      .optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict();

export const coScholasticActivityIdParamsSchema = z.object({ id: uuidSchema });

export const classCoScholasticActivitySchema = z.object({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  activityId: z.string().uuid(),
  activityName: z.string(),
  activityCode: z.string(),
  activityStatus: z.enum(['ACTIVE', 'ARCHIVED']),
  displayOrder: z.number().int(),
});
export const classCoScholasticActivityResponseSchema = z.object({
  data: classCoScholasticActivitySchema,
});
export const classCoScholasticActivityListResponseSchema = z.object({
  data: z.array(classCoScholasticActivitySchema),
});

export const listClassCoScholasticActivitiesQuerySchema = z.object({
  academicYearId: uuidSchema,
});

export const createClassCoScholasticActivityBodySchema = z
  .object({
    academicYearId: uuidSchema,
    activityId: uuidSchema,
    displayOrder: z.number().int().min(0).max(32767).optional(),
  })
  .strict();

export const updateClassCoScholasticActivityBodySchema = z
  .object({
    displayOrder: z.number().int().min(0).max(32767).optional(),
  })
  .strict();

/** Reconciles the activities assigned to a class in one request. */
export const saveClassCoScholasticActivitiesBodySchema = z
  .object({
    academicYearId: uuidSchema,
    activities: z
      .array(
        z
          .object({
            activityId: uuidSchema,
            displayOrder: z.number().int().min(0).max(32767).optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const classCoScholasticActivityIdParamsSchema = z.object({ id: uuidSchema });
export const classIdParamsSchema = z.object({ id: uuidSchema });

/* ── Per-student co-curricular records ── */

export const studentCoScholasticRecordSchema = z.object({
  id: z.string().uuid(),
  studentId: z.string().uuid(),
  studentName: z.string(),
  rollNumber: z.string().nullable(),
  activityId: z.string().uuid(),
  activityName: z.string(),
  grade: z.string(),
  updatedAt: z.string(),
});
export const studentCoScholasticRecordListResponseSchema = z.object({
  data: z.array(studentCoScholasticRecordSchema),
});
export const listStudentCoScholasticRecordsQuerySchema = z.object({
  academicYearId: uuidSchema,
});

export const coScholasticGradeSchema = z.enum(['A', 'B', 'C', 'D']);

export const coScholasticRecordRowSchema = z
  .object({
    sourceRow: z.number().int().positive().optional(),
    rollNumber: z.string().trim().max(20).nullable().optional(),
    studentName: z.string().trim().min(2).max(120),
    grades: z
      .array(
        z
          .object({
            activityId: uuidSchema,
            grade: coScholasticGradeSchema,
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

export const saveStudentCoScholasticRecordsBodySchema = z
  .object({
    academicYearId: uuidSchema,
    rows: z.array(coScholasticRecordRowSchema).min(1).max(5000),
  })
  .strict();

export const coScholasticRecordErrorSchema = z.object({
  row: z.number().int(),
  column: z.string().nullable(),
  message: z.string(),
});

export const saveStudentCoScholasticRecordsResponseSchema = z.object({
  data: z.object({
    created: z.number().int(),
    updated: z.number().int(),
    total: z.number().int(),
    errors: z.array(coScholasticRecordErrorSchema),
  }),
});
