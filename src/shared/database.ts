interface PostgresErrorLike {
  code?: string;
  constraint_name?: string;
  detail?: string;
}

/**
 * Drizzle wraps driver errors in a `DrizzleQueryError` whose `cause` is the
 * original `PostgresError`. Walk the cause chain so callers can classify the
 * database failure without depending on Drizzle's wrapper shape.
 */
function findPostgresError(error: unknown, depth = 0): PostgresErrorLike | null {
  if (depth > 5 || !error || typeof error !== 'object') return null;
  const candidate = error as PostgresErrorLike & { cause?: unknown };
  if (typeof candidate.code === 'string') return candidate;
  return findPostgresError(candidate.cause, depth + 1);
}

export function isUniqueViolation(error: unknown): boolean {
  return findPostgresError(error)?.code === '23505';
}

/** Name of the violated unique constraint/index, or null when it is not a 23505. */
export function uniqueViolationConstraint(error: unknown): string | null {
  const pgError = findPostgresError(error);
  if (pgError?.code !== '23505') return null;
  return pgError.constraint_name ?? null;
}

export function isForeignKeyViolation(error: unknown): boolean {
  return findPostgresError(error)?.code === '23503';
}

