import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

loadEnv();

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(5000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET must be at least 32 characters'),
  IP_HASH_PEPPER: z.string().min(16, 'IP_HASH_PEPPER must be at least 16 characters'),
  // Comma-separated list of allowed frontend origins. First is the canonical origin.
  APP_ORIGIN: z
    .string()
    .min(1)
    .default('http://localhost:5173')
    .refine(
      (value) =>
        value.split(',').every((origin) => {
          try {
            new URL(origin.trim());
            return true;
          } catch {
            return false;
          }
        }),
      'APP_ORIGIN must be a valid URL or comma-separated list of URLs',
    ),
  // Keep "strict" when the client and API share a registrable domain. Set
  // "none" only when they are on unrelated sites and both use HTTPS.
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  TRUST_PROXY: booleanString('false'),
  // Database pool tuning. Increase DB_POOL_MAX for higher write concurrency.
  DB_POOL_MAX: z.coerce.number().int().positive().max(100).default(20),
  DB_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().nonnegative().default(20),
  DB_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(10),
  DB_MAX_LIFETIME_SECONDS: z.coerce.number().int().nonnegative().default(60 * 30),
  /** "console" logs messages in development; "smtp" delivers through the configured relay. */
  MAIL_DRIVER: z.enum(['console', 'none', 'smtp']).default('console'),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().max(65535).optional(),
  SMTP_SECURE: booleanString('false'),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(1).optional(),
  // Web application client ID used to verify Sign In With Google ID tokens.
  // The ID-token flow needs no client secret or redirect URI.
  GOOGLE_CLIENT_ID: z.string().optional(),
  // Server-only Cloudinary credentials for student, user and school images.
  // Never expose these to the client through a VITE_ variable.
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  // Folder (and optional sub-folders) used for uploaded assets.
  CLOUDINARY_FOLDER: z.string().min(1).default('marksmint'),
  // Optional Redis used for the public results cache. Leave unset (or empty)
  // to run without a cache; the API degrades gracefully if Redis is unreachable.
  REDIS_URL: z.string().url().optional().or(z.literal('')),
}).superRefine((value, ctx) => {
  if (value.MAIL_DRIVER !== 'smtp') return;
  const required = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
  for (const key of required) {
    if (value[key] === undefined || value[key] === '') {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: `${key} is required when MAIL_DRIVER=smtp`,
      });
    }
  }
});

export type Env = z.infer<typeof envSchema>;

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Fail fast and loudly: a misconfigured server must never start half-way.
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

export const env: Env = parsed.data;

export const appOrigins: string[] = env.APP_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
export const primaryAppOrigin: string = appOrigins[0] ?? 'http://localhost:5173';

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export const isDevelopment = env.NODE_ENV === 'development';
