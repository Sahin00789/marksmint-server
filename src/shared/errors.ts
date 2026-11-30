/**
 * Stable, documented error codes (`04_API_CONTRACTS.md` §1.7).
 * Codes are append-only; never rename or reuse one.
 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'AUTH_REQUIRED',
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_SESSION_REVOKED',
  'AUTH_EMAIL_NOT_VERIFIED',
  'AUTH_FORBIDDEN',
  'AUTH_CSRF_INVALID',
  'AUTH_ORIGIN_INVALID',
  'ACCOUNT_INACTIVE',
  'ACCOUNT_LOCKED',
  'RESOURCE_NOT_FOUND',
  'DUPLICATE_RESOURCE',
  'VERSION_CONFLICT',
  'INVALID_STATE_TRANSITION',
  'RESULT_INCOMPLETE',
  'OVERALL_RESULT_INCOMPLETE',
  'RESULT_MARKSHEETS_PENDING',
  'RESULT_CONFIGURATION_INVALID',
  'PUBLICATION_IN_PROGRESS',
  'SOURCE_CHANGED',
  'PUBLICATION_NOT_ACTIVE',
  'SNAPSHOT_NOT_AVAILABLE',
  'STALE_SOURCE',
  'PUBLICATION_EXISTS',
  'ACTIVE_YEAR_CONFLICT',
  'ASSIGNMENT_CONFLICT',
  'IMPORT_VALIDATION_FAILED',
  'IMPORT_STATE_INVALID',
  'IMPORT_TOO_LARGE',
  'RESULT_NOT_FOUND',
  'DOWNLOAD_TOKEN_INVALID',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorDetail {
  path?: string;
  message: string;
  [key: string]: unknown;
}

type Details = ErrorDetail[] | Record<string, unknown>;

/**
 * A predictable, safe domain error. Anything that is not an AppError is treated
 * as an unexpected 500 and is never surfaced to the client.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: Details;

  constructor(code: ErrorCode, statusCode: number, message: string, details?: Details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const validationError = (message = 'Some fields are invalid.', details?: Details) =>
  new AppError('VALIDATION_ERROR', 400, message, details);

export const authRequired = (message = 'Authentication required.') =>
  new AppError('AUTH_REQUIRED', 401, message);

export const invalidCredentials = (
  message = 'The email or sign-in code is incorrect.',
) => new AppError('AUTH_INVALID_CREDENTIALS', 401, message);

export const sessionRevoked = (
  message = 'Your session has ended. Please sign in again.',
) => new AppError('AUTH_SESSION_REVOKED', 401, message);

export const emailNotVerified = (
  message = 'Verify your email address to perform this action.',
) => new AppError('AUTH_EMAIL_NOT_VERIFIED', 403, message);

export const forbidden = (
  message = 'You do not have access to this resource.',
) => new AppError('AUTH_FORBIDDEN', 403, message);

export const csrfInvalid = (message = 'The security token is invalid or missing.') =>
  new AppError('AUTH_CSRF_INVALID', 403, message);

export const originInvalid = (message = 'The request origin is not allowed.') =>
  new AppError('AUTH_ORIGIN_INVALID', 403, message);

export const accountInactive = (
  message = 'This account is not active. Contact your school administrator.',
) => new AppError('ACCOUNT_INACTIVE', 403, message);

export const accountLocked = (
  message = 'Too many failed sign-in attempts. Try again later.',
) => new AppError('ACCOUNT_LOCKED', 429, message);

export const notFound = (message = 'Resource not found.') =>
  new AppError('RESOURCE_NOT_FOUND', 404, message);

export const duplicate = (
  message = 'A resource with these details already exists.',
  details?: Details,
) => new AppError('DUPLICATE_RESOURCE', 409, message, details);

export const versionConflict = (message: string, details?: Details) =>
  new AppError('VERSION_CONFLICT', 409, message, details);

export const invalidState = (message: string, details?: Details) =>
  new AppError('INVALID_STATE_TRANSITION', 409, message, details);

export const activeYearConflict = (message: string, details?: Details) =>
  new AppError('ACTIVE_YEAR_CONFLICT', 409, message, details);

export const assignmentConflict = (message: string, details?: Details) =>
  new AppError('ASSIGNMENT_CONFLICT', 409, message, details);

export const internal = (message = 'Something went wrong.') =>
  new AppError('INTERNAL_ERROR', 500, message);

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
