import { z } from 'zod';
import { MAX_BULK_IMPORT_ROWS, bulkImportResultSchema } from '../../shared/bulk-import.js';
import { dateOnlySchema, uuidSchema } from '../../shared/validation.js';

const imageDataUrlPattern = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * PNG/JPEG/WebP data URLs only. The browser resizes photos to 200 KB before
 * sending them (~273k base64 chars), for both single and bulk uploads.
 */
export const studentPhotoDataUrlSchema = z
  .string()
  .max(274_000, 'Image is too large. Use a file under 200 KB.')
  .regex(imageDataUrlPattern, 'Upload a PNG, JPEG or WebP image.');

export const bulkStudentPhotoDataUrlSchema = studentPhotoDataUrlSchema;

export const studentListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  academicYearId: uuidSchema.optional(),
  classId: uuidSchema.optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  sort: z.enum(['name', 'rollNumber', 'createdAt']).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(500).optional(),
});

export const studentPlacementSchema = z
  .object({
    academicYearId: uuidSchema,
    classId: uuidSchema,
    rollNumber: z.string().trim().min(1).max(20).optional(),
  })
  .strict();

export const studentListItemSchema = z.object({
  id: z.string().uuid(),
  fullName: z.string(),
  dateOfBirth: z.string().nullable(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).nullable(),
  guardianName: z.string().nullable(),
  guardianMobile: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  academicYearId: z.string().uuid().nullable(),
  classId: z.string().uuid().nullable(),
  className: z.string().nullable(),
  rollNumber: z.string().nullable(),
  photoUrl: z.string().url().nullable(),
});

export const studentListResponseSchema = z.object({
  data: z.array(studentListItemSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const studentDetailSchema = studentListItemSchema.extend({
  deactivatedAt: z.string().nullable(),
  deactivationReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const studentResponseSchema = z.object({ data: studentDetailSchema });

export const studentIdParamsSchema = z.object({ id: uuidSchema });

/** Typed full name is required so a permanent delete cannot happen by accident. */
export const deleteStudentBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const deleteStudentResponseSchema = z.object({
  data: z.object({ id: z.string().uuid() }),
});

export const createStudentBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    dateOfBirth: dateOnlySchema,
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
    guardianName: z.string().trim().min(2).max(120),
    guardianMobile: z
      .union([z.string().trim().regex(/^\+?[0-9 -]{6,20}$/), z.literal(''), z.null()])
      .optional(),
    email: z.union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()]).optional(),
    address: z.union([z.string().trim().max(500), z.literal(''), z.null()]).optional(),
    placement: studentPlacementSchema.optional(),
  })
  .strict();

export const updateStudentBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    dateOfBirth: dateOnlySchema.optional(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
    guardianName: z.string().trim().min(2).max(120).optional(),
    guardianMobile: z
      .union([z.string().trim().regex(/^\+?[0-9 -]{6,20}$/), z.literal(''), z.null()])
      .optional(),
    email: z.union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()]).optional(),
    address: z.union([z.string().trim().max(500), z.literal(''), z.null()]).optional(),
    placement: studentPlacementSchema.nullable().optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const updateStudentSubjectsBodySchema = z
  .object({
    subjectIds: z.array(uuidSchema).max(100),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

/** Applies optional-subject selections for many students in one transaction. */
export const updateStudentSubjectsBatchBodySchema = z
  .object({
    updates: z
      .array(
        z
          .object({
            studentId: uuidSchema,
            subjectIds: z.array(uuidSchema).max(100),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();

export const updateStudentSubjectsBatchResponseSchema = z.object({
  data: z.object({ updated: z.number().int() }),
});

export const studentSubjectsSchema = z.object({
  registrations: z.array(
    z.object({
      id: z.string().uuid(),
      subjectId: z.string().uuid(),
      subjectName: z.string(),
      subjectCode: z.string(),
      status: z.enum(['ACTIVE', 'DROPPED']),
      registeredOn: z.string(),
    }),
  ),
  subjects: z.array(
    z.object({
      subjectId: z.string().uuid(),
      subjectName: z.string(),
      subjectCode: z.string(),
      isOptional: z.boolean(),
      displayOrder: z.number().int(),
    }),
  ),
});
export const studentSubjectsResponseSchema = z.object({ data: studentSubjectsSchema });

export const classOptionalSubjectsQuerySchema = z.object({
  academicYearId: uuidSchema,
  classId: uuidSchema,
});

export const classOptionalSubjectsResponseSchema = z.object({
  data: z.object({
    subjects: z.array(
      z.object({
        subjectId: z.string().uuid(),
        subjectName: z.string(),
        subjectCode: z.string(),
        isOptional: z.boolean(),
        displayOrder: z.number().int(),
      }),
    ),
    registrations: z.array(
      z.object({
        studentId: z.string().uuid(),
        subjectId: z.string().uuid(),
        status: z.enum(['ACTIVE', 'DROPPED']),
      }),
    ),
  }),
});

export const deactivateStudentBodySchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const reactivateStudentBodySchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

export const uploadStudentPhotoBodySchema = z
  .object({ imageDataUrl: studentPhotoDataUrlSchema })
  .strict();

export const bulkStudentPhotoItemSchema = z
  .object({
    studentId: uuidSchema,
    imageDataUrl: bulkStudentPhotoDataUrlSchema,
  })
  .strict();

export const bulkStudentPhotoBodySchema = z
  .object({
    photos: z.array(bulkStudentPhotoItemSchema).min(1).max(50),
  })
  .strict();

export const bulkStudentPhotoResponseSchema = z.object({
  data: z.object({
    updated: z.number().int(),
    failed: z.array(
      z.object({
        studentId: z.string().uuid(),
        message: z.string(),
      }),
    ),
  }),
});

/* ------------------------------------------------------------------ */
/* Spreadsheet import (rows parsed by the browser)                      */
/* ------------------------------------------------------------------ */

const sourceRowSchema = z.number().int().min(2).max(1_000_000).optional();

export const studentImportRowSchema = z
  .object({
    sourceRow: sourceRowSchema,
    fullName: z.string().trim().min(2).max(120),
    dateOfBirth: dateOnlySchema,
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
    guardianName: z.string().trim().min(2).max(120),
    guardianMobile: z
      .string({ error: 'Mobile Number is required.' })
      .trim()
      .min(1, 'Mobile Number is required.')
      .regex(/^\+?[0-9 -]{6,20}$/, 'Use digits, spaces, dashes or an optional leading +.'),
    address: z
      .string({ error: 'Address is required.' })
      .trim()
      .min(1, 'Address is required.')
      .max(500),
    email: z
      .union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()])
      .optional()
      .transform((value) => (value === undefined || value === '' ? null : value)),
    rollNumber: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/, 'Use letters, numbers, dots, dashes or underscores.'),
  })
  .strict();

export const studentImportBodySchema = z
  .object({
    academicYearId: uuidSchema,
    classId: uuidSchema,
    originalFilename: z.string().trim().max(255).optional(),
    rows: z.array(z.unknown()).min(1).max(MAX_BULK_IMPORT_ROWS),
  })
  .strict();

export type StudentImportBody = z.infer<typeof studentImportBodySchema>;

export const studentImportResponseSchema = z.object({ data: bulkImportResultSchema });
