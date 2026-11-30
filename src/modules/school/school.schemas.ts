import { z } from 'zod';
import { timezoneSchema } from '../../shared/validation.js';

const optionalEmail = z
  .union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()])
  .optional();

const optionalWebsite = z
  .union([z.string().trim().url().max(200), z.literal(''), z.null()])
  .optional();

const singleLineText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\r\n]*$/, `${label} must be a single line.`)
    .nullable()
    .optional();

const imageDataUrlSchema = z
  .string()
  .max(1_500_000, 'Logo is too large. Use a file under 1 MB.')
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
    'Upload a PNG, JPEG or WebP logo.',
  );

export const updateSchoolLogoBodySchema = z
  .object({
    logoDataUrl: imageDataUrlSchema.nullable(),
  })
  .strict();

export const updateSchoolBodySchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    motto: singleLineText(160, 'Motto'),
    branchName: singleLineText(120, 'Branch name'),
    trustName: singleLineText(160, 'Trust name'),
    affiliatedBoard: singleLineText(160, 'Affiliated board'),
    registrationNumber: singleLineText(80, 'Registration number'),
    udiseCode: singleLineText(80, 'UDISE code'),
    logoDataUrl: imageDataUrlSchema.nullable().optional(),
    addressLine1: z.string().trim().max(200).nullable().optional(),
    addressLine2: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    district: z.string().trim().max(100).nullable().optional(),
    block: z.string().trim().max(100).nullable().optional(),
    state: z.string().trim().max(100).nullable().optional(),
    postalCode: z.string().trim().max(30).nullable().optional(),
    country: z.string().trim().max(100).nullable().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    email: optionalEmail,
    website: optionalWebsite,
    timezone: timezoneSchema.optional(),
  })
  .strict();

export const schoolProfileSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  motto: z.string().nullable(),
  branchName: z.string().nullable(),
  logoUrl: z.string().nullable(),
  trustName: z.string().nullable(),
  affiliatedBoard: z.string().nullable(),
  registrationNumber: z.string().nullable(),
  udiseCode: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  block: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
  timezone: z.string(),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});

export const schoolResponseSchema = z.object({ data: schoolProfileSchema });

export const publicDisclosureSchema = z
  .object({
    showSubjectMarks: z.boolean(),
    showComponents: z.boolean(),
    showGrade: z.boolean(),
    showRank: z.boolean(),
    showResultStatus: z.boolean(),
    showPublicationDate: z.boolean(),
    showSchoolLogo: z.boolean(),
    notice: z.string().max(500).nullable(),
  })
  .strict();

export const updateSettingsBodySchema = z
  .object({
    publicDisclosure: publicDisclosureSchema.optional(),
    allowTeacherMarksImport: z.boolean().optional(),
    publicResultsEnabled: z.boolean().optional(),
    marksAutosaveEnabled: z.boolean().optional(),
  })
  .strict();

export const settingsSchema = z.object({
  publicDisclosure: publicDisclosureSchema,
  allowTeacherMarksImport: z.boolean(),
  publicResultsEnabled: z.boolean(),
  marksAutosaveEnabled: z.boolean(),
});

export const settingsResponseSchema = z.object({ data: settingsSchema });
