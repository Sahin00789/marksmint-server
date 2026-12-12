import { z } from 'zod';
import { timezoneSchema } from '../../shared/validation.js';

export const userSummarySchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['SCHOOL_ADMIN', 'TEACHER']),
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']),
  emailVerified: z.boolean(),
  teacherCode: z.string().nullable(),
  designation: z.string().nullable(),
  qualification: z.string().nullable(),
  address: z.string().nullable(),
  photoDataUrl: z.string().nullable(),
  signatureDataUrl: z.string().nullable(),
});

export const schoolSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  motto: z.string().nullable(),
  branchName: z.string().nullable(),
  udiseCode: z.string().nullable(),
  logoUrl: z.string().nullable(),
  timezone: z.string(),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});

export const registerSchoolBodySchema = z
  .object({
    registrationToken: z.string().min(20).max(4096),
    schoolName: z.string().trim().min(2).max(160),
    /** Optional label that lets two schools share a name. */
    branchName: z
      .string()
      .trim()
      .max(120)
      .regex(/^[^\r\n]*$/, 'Branch name must be a single line.')
      .optional(),
    slug: z.string().trim().min(3).max(60).optional(),
    adminFullName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email(),
    phone: z.string().trim().min(6).max(32).optional(),
    addressLine1: z.string().trim().min(2).max(200),
    /** Post office / locality fetched from the PIN lookup. */
    addressLine2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(100),
    district: z.string().trim().min(2).max(100),
    block: z.string().trim().min(1).max(100),
    state: z.string().trim().min(2).max(100),
    postalCode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.'),
    country: z.string().trim().max(100).optional(),
    /** Kept optional for older clients; new registrations use the school default. */
    timezone: timezoneSchema.optional(),
    acceptTerms: z.literal(true),
  })
  .strict();

export const postalLookupQuerySchema = z
  .object({
    pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.'),
  })
  .strict();

/** Live availability probe used while the registration form is being filled. */
export const schoolIdentityQuerySchema = z
  .object({
    schoolName: z.string().trim().min(2).max(160),
    branchName: z
      .string()
      .trim()
      .max(120)
      .regex(/^[^\r\n]*$/, 'Branch name must be a single line.')
      .optional(),
  })
  .strict();

export const schoolIdentityResponseSchema = z.object({
  data: z.object({
    /** Any school already uses this name, with or without a branch. */
    nameExists: z.boolean(),
    /** Only meaningful when a branch name was supplied. */
    branchExists: z.boolean(),
  }),
});

const postalOfficeSchema = z.object({
  Name: z.string(),
  Block: z.string().nullable(),
  District: z.string(),
  State: z.string(),
});

export const postalLookupResponseSchema = z.object({
  data: z.object({
    pincode: z.string(),
    offices: z.array(postalOfficeSchema).min(1),
  }),
});

export const registrationEmailStartBodySchema = z
  .object({ email: z.string().trim().toLowerCase().email() })
  .strict();

export const registrationEmailVerifyBodySchema = z
  .object({
    challengeToken: z.string().min(20).max(4096),
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
  })
  .strict();

export const googleNonceResponseSchema = z.object({
  data: z.object({ nonce: z.string().min(16) }),
});

const googleIdToken = z.string().min(100).max(8192);
const googleNonce = z.string().min(16).max(256);

export const registrationGoogleBodySchema = z
  .object({
    idToken: googleIdToken,
    nonce: googleNonce,
  })
  .strict();

export const registrationEmailStartResponseSchema = z.object({
  data: z.object({
    sent: z.literal(true),
    email: z.string(),
    challengeToken: z.string(),
    expiresInSeconds: z.number().int().positive(),
    /** Development-only convenience so the flow is testable without SMTP. */
    devCode: z.string().optional(),
  }),
});

export const registrationEmailVerifyResponseSchema = z.object({
  data: z.object({
    registrationToken: z.string(),
    email: z.string(),
    method: z.literal('EMAIL_OTP'),
  }),
});

export const registrationGoogleResponseSchema = z.object({
  data: z.object({
    registrationToken: z.string(),
    email: z.string(),
    method: z.literal('GOOGLE'),
    name: z.string().optional(),
    picture: z.string().optional(),
  }),
});

export const loginEmailStartBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(['SCHOOL_ADMIN', 'TEACHER']).optional(),
  })
  .strict();

export const loginEmailStartResponseSchema = z.object({
  data: z.object({
    sent: z.literal(true),
    email: z.string(),
    challengeToken: z.string(),
    expiresInSeconds: z.number().int().positive(),
    devCode: z.string().optional(),
  }),
});

export const loginEmailVerifyBodySchema = z
  .object({
    challengeToken: z.string().min(20).max(4096),
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
    role: z.enum(['SCHOOL_ADMIN', 'TEACHER']).optional(),
    deviceId: z.string().min(1).max(255).optional(),
  })
  .strict();

export const loginGoogleBodySchema = z
  .object({
    idToken: googleIdToken,
    nonce: googleNonce,
    role: z.enum(['SCHOOL_ADMIN', 'TEACHER']).optional(),
    deviceId: z.string().min(1).max(255).optional(),
  })
  .strict();

export const verifyEmailBodySchema = z.object({ token: z.string().min(16).max(200) }).strict();

export const emailOnlyBodySchema = z
  .object({ email: z.string().trim().toLowerCase().email() })
  .strict();

export const revokeSessionsBodySchema = z
  .object({ scope: z.enum(['OTHERS', 'ALL']) })
  .strict();

export const sessionParamsSchema = z.object({ id: z.string().uuid() });

export const activeYearSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
});

/** Browser-resized data URLs arrive here; the server stores them on Cloudinary. */
const imageDataUrlSchema = z
  .string()
  .max(1_500_000, 'Image is too large. Use a file under 1 MB.')
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
    'Upload a PNG, JPEG or WebP image.',
  );

export const updateProfileBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    designation: z.string().trim().max(120).nullable().optional(),
    qualification: z.string().trim().max(240).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    photoDataUrl: imageDataUrlSchema.nullable().optional(),
    signatureDataUrl: imageDataUrlSchema.nullable().optional(),
  })
  .strict();

export const profileResponseSchema = z.object({ data: userSummarySchema });

export const meResponseSchema = z.object({
  data: z.object({
    user: userSummarySchema,
    school: schoolSummarySchema,
    activeAcademicYear: activeYearSchema.nullable(),
    permissions: z.object({
      canManageSchool: z.boolean(),
      canPublishResults: z.boolean(),
      canManageTeachers: z.boolean(),
    }),
  }),
});

/**
 * Bootstrap issues fresh tokens and, on cold loads, the profile too so the
 * client does not need a second /auth/me request before rendering.
 */
export const bootstrapResponseSchema = z.object({
  data: z.object({
    accessToken: z.string(),
    expiresIn: z.number().int().positive(),
    csrfToken: z.string(),
    profile: meResponseSchema.shape.data.optional(),
  }),
});

export const authResponseSchema = z.object({
  data: z.object({
    accessToken: z.string(),
    expiresIn: z.number().int().positive(),
    csrfToken: z.string(),
    user: userSummarySchema,
    school: schoolSummarySchema,
    emailVerified: z.boolean(),
  }),
});

export const tokensResponseSchema = z.object({
  data: z.object({
    accessToken: z.string(),
    expiresIn: z.number().int().positive(),
    csrfToken: z.string(),
  }),
});

export const verifyEmailResponseSchema = z.object({
  data: z.object({ emailVerified: z.literal(true) }),
});

export const sessionsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().uuid(),
      createdAt: z.string(),
      lastUsedAt: z.string().nullable(),
      ipHashPrefix: z.string().nullable(),
      userAgent: z.string().nullable(),
      current: z.boolean(),
    }),
  ),
});

