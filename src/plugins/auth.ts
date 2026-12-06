import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { appOrigins } from '../config/env.js';
import {
  accountInactive,
  authRequired,
  emailNotVerified,
  forbidden,
  originInvalid,
  sessionRevoked,
} from '../shared/errors.js';
import { isExpired } from '../shared/time.js';
import { toAuthContext } from '../modules/auth/auth.mapper.js';
import * as repo from '../modules/auth/auth.repository.js';
import {
  CSRF_COOKIE,
  REFRESH_COOKIE,
  csrfCookieOptions,
  refreshCookieOptions,
  verifyAccessToken,
} from '../modules/auth/auth.tokens.js';

/**
 * Every request re-loads the session, user, school and role from the database.
 * The access token contributes only a user id and session id; it never carries
 * role or tenant claims that the client could influence.
 */
export const authenticate: preHandlerHookHandler = async (request) => {
  const header = request.headers.authorization;
  if (!header || !header.toLowerCase().startsWith('bearer ')) {
    throw authRequired();
  }
  const token = header.slice(7).trim();
  if (!token) throw authRequired();

  const claims = await verifyAccessToken(token);
  const context = await repo.findSessionContext(claims.sessionId, claims.userId);
  if (!context) throw sessionRevoked();
  if (context.session.revokedAt !== null) throw sessionRevoked();
  if (isExpired(context.session.expiresAt)) throw sessionRevoked();
  if (context.user.status !== 'ACTIVE' || context.school.status !== 'ACTIVE') {
    throw accountInactive();
  }

  request.auth = toAuthContext(context);
};

export const requireAdmin: preHandlerHookHandler = async (request) => {
  if (!request.auth) throw authRequired();
  if (request.auth.user.role !== 'SCHOOL_ADMIN') throw forbidden();
};

export const requireVerifiedEmail: preHandlerHookHandler = async (request) => {
  if (!request.auth) throw authRequired();
  if (request.auth.user.emailVerifiedAt === null) throw emailNotVerified();
};

/** Cookie-authenticated endpoints must come from a configured client origin. */
export function assertTrustedOrigin(request: FastifyRequest): void {
  const origin = request.headers.origin;
  if (!origin || !appOrigins.includes(origin)) {
    throw originInvalid();
  }
}

export function sessionCookies(
  reply: FastifyReply,
  cookies: { refreshToken: string; csrfToken: string },
): void {
  reply.setCookie(REFRESH_COOKIE, cookies.refreshToken, refreshCookieOptions());
  reply.setCookie(CSRF_COOKIE, cookies.csrfToken, csrfCookieOptions());
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  reply.clearCookie(CSRF_COOKIE, { path: '/api/v1/auth' });
}
