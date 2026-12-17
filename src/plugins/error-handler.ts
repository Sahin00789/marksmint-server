import type { FastifyInstance } from 'fastify';
import { isPublicationBlocked } from '../modules/results/results.service.js';
import { isAppError } from '../shared/errors.js';

interface ValidationItem {
  instancePath?: string;
  message?: string;
  params?: Record<string, unknown>;
}

function fieldPath(instancePath: string | undefined): string | undefined {
  if (!instancePath) return undefined;
  return instancePath.replace(/^\//, '').replace(/\//g, '.') || undefined;
}

/**
 * Drizzle wraps driver errors in `DrizzleQueryError`, so the PostgreSQL
 * SQLSTATE lives on `error.cause` rather than the surfaced error. Walk the
 * cause chain to find it without mistaking an application error code for one.
 */
function postgresErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current !== undefined && current !== null && depth < 5; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: 'Resource not found.',
        requestId: request.id,
      },
    });
  });

  app.setErrorHandler((error, request, reply) => {
    // Publication readiness/publish are the one documented exception to the
    // { error } envelope: the UI consumes the readiness report directly.
    if (isPublicationBlocked(error)) {
      reply.code(error.statusCode).send({
        success: false,
        code: error.code,
        message: error.message,
        ...error.payload,
        requestId: request.id,
      });
      return;
    }

    if (isAppError(error)) {
      reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
          requestId: request.id,
        },
      });
      return;
    }

    // Unique / exclusion / check violations surfaced from PostgreSQL. Drizzle
    // wraps the driver error, so inspect the cause chain for the SQLSTATE.
    const pgCode = postgresErrorCode(error);
    if (pgCode === '23505') {
      reply.code(409).send({
        error: {
          code: 'DUPLICATE_RESOURCE',
          message: 'A resource with these details already exists.',
          requestId: request.id,
        },
      });
      return;
    }
    if (pgCode === '23P01') {
      reply.code(409).send({
        error: {
          code: 'INVALID_STATE_TRANSITION',
          message: 'The submitted values conflict with an existing record.',
          requestId: request.id,
        },
      });
      return;
    }
    // Check-constraint violations are data conflicts, not server faults, so a
    // publish that hits a stale constraint surfaces as 409 instead of a 500.
    if (pgCode === '23514') {
      reply.code(409).send({
        error: {
          code: 'INVALID_STATE_TRANSITION',
          message: 'The submitted values conflict with the stored data constraints.',
          requestId: request.id,
        },
      });
      return;
    }

    const validation = (error as { validation?: ValidationItem[] }).validation;
    if (validation && validation.length > 0) {
      reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Some fields are invalid.',
          details: validation.map((item) => ({
            ...(fieldPath(item.instancePath) ? { path: fieldPath(item.instancePath) } : {}),
            message: item.message ?? 'Invalid value.',
          })),
          requestId: request.id,
        },
      });
      return;
    }

    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 429) {
      reply.code(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down.',
          requestId: request.id,
        },
      });
      return;
    }
    if (statusCode === 413) {
      reply.code(413).send({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'The request body is too large.',
          requestId: request.id,
        },
      });
      return;
    }
    if (statusCode === 415) {
      reply.code(415).send({
        error: {
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Only JSON requests are supported.',
          requestId: request.id,
        },
      });
      return;
    }
    if (statusCode === 400) {
      reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The request could not be parsed.',
          requestId: request.id,
        },
      });
      return;
    }

    request.log.error({ err: error }, 'unhandled request error');
    reply.code(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong.',
        requestId: request.id,
      },
    });
  });
}
