import { randomUUID } from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import { env, isProduction } from '../../config/env.js';
import { hmacSha256Hex, safeEqualHex, sha256Hex } from '../../shared/crypto.js';
import { authRequired, sessionRevoked, validationError } from '../../shared/errors.js';
import type { AccessTokenClaims } from './auth.types.js';

const secret = new TextEncoder().encode(env.JWT_SECRET);

export const ACCESS_TOKEN_TTL_SECONDS = env.ACCESS_TOKEN_TTL_MINUTES * 60;
// Refresh tokens are bound to the user's device and expire after a sliding window.
export const REFRESH_TOKEN_TTL_MS = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const REGISTRATION_EMAIL_CHALLENGE_TTL_SECONDS = 10 * 60;
export const LOGIN_EMAIL_CHALLENGE_TTL_SECONDS = 10 * 60;
export const REGISTRATION_TICKET_TTL_SECONDS = 30 * 60;

export const REFRESH_COOKIE = 'mm_refresh';
export const CSRF_COOKIE = 'mm_csrf';
export const GOOGLE_NONCE_COOKIE = 'mm_google_nonce';
export const GOOGLE_NONCE_TTL_SECONDS = 15 * 60;

const REGISTRATION_EMAIL_AUDIENCE = 'marksmint:registration-email';
const LOGIN_EMAIL_AUDIENCE = 'marksmint:login-email';
const REGISTRATION_TICKET_AUDIENCE = 'marksmint:registration';
const REGISTRATION_TICKET_TYPE = 'registration-ticket';
const REGISTRATION_EMAIL_TYPE = 'registration-email-challenge';
const LOGIN_EMAIL_TYPE = 'login-email-challenge';

export interface LoginEmailChallenge {
  email: string;
  codeHash: string;
  role?: 'SCHOOL_ADMIN' | 'TEACHER';
}

export async function signLoginEmailChallenge(
  challenge: LoginEmailChallenge,
): Promise<string> {
  return new SignJWT({
    typ: LOGIN_EMAIL_TYPE,
    email: challenge.email,
    codeHash: challenge.codeHash,
    ...(challenge.role ? { role: challenge.role } : {}),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setAudience(LOGIN_EMAIL_AUDIENCE)
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(`${LOGIN_EMAIL_CHALLENGE_TTL_SECONDS}s`)
    .sign(secret);
}

export async function readLoginEmailChallenge(
  token: string,
): Promise<LoginEmailChallenge> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      audience: LOGIN_EMAIL_AUDIENCE,
      clockTolerance: 5,
    });

    if (
      payload.typ !== LOGIN_EMAIL_TYPE ||
      typeof payload.email !== 'string' ||
      typeof payload.codeHash !== 'string'
    ) {
      throw new Error('Invalid login challenge payload');
    }

    return {
      email: payload.email,
      codeHash: payload.codeHash,
      role: (payload.role as 'SCHOOL_ADMIN' | 'TEACHER') || undefined,
    };
  } catch {
    throw validationError('That sign-in code has expired. Request a new one.');
  }
}

export type RegistrationMethod = 'EMAIL_OTP' | 'GOOGLE';

export interface RegistrationEmailChallenge {
  email: string;
  codeHash: string;
}

export interface RegistrationTicket {
  email: string;
  method: RegistrationMethod;
  name?: string;
  googleId?: string;
}

export async function signRegistrationEmailChallenge(
  challenge: RegistrationEmailChallenge,
): Promise<string> {
  return new SignJWT({
    typ: REGISTRATION_EMAIL_TYPE,
    email: challenge.email,
    codeHash: challenge.codeHash,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setAudience(REGISTRATION_EMAIL_AUDIENCE)
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(`${REGISTRATION_EMAIL_CHALLENGE_TTL_SECONDS}s`)
    .sign(secret);
}

export async function readRegistrationEmailChallenge(
  token: string,
): Promise<RegistrationEmailChallenge> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      audience: REGISTRATION_EMAIL_AUDIENCE,
      clockTolerance: 5,
    });

    if (
      payload.typ !== REGISTRATION_EMAIL_TYPE ||
      typeof payload.email !== 'string' ||
      typeof payload.codeHash !== 'string'
    ) {
      throw new Error('Invalid registration challenge payload');
    }

    return { email: payload.email, codeHash: payload.codeHash };
  } catch {
    throw validationError('That verification code has expired. Request a new one.');
  }
}

export async function issueRegistrationTicket(ticket: RegistrationTicket): Promise<string> {
  return new SignJWT({
    typ: REGISTRATION_TICKET_TYPE,
    email: ticket.email,
    method: ticket.method,
    ...(ticket.name ? { name: ticket.name } : {}),
    ...(ticket.googleId ? { googleId: ticket.googleId } : {}),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setAudience(REGISTRATION_TICKET_AUDIENCE)
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(`${REGISTRATION_TICKET_TTL_SECONDS}s`)
    .sign(secret);
}

export async function readRegistrationTicket(token: string): Promise<RegistrationTicket> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      audience: REGISTRATION_TICKET_AUDIENCE,
      clockTolerance: 5,
    });

    if (
      payload.typ !== REGISTRATION_TICKET_TYPE ||
      typeof payload.email !== 'string' ||
      (payload.method !== 'EMAIL_OTP' && payload.method !== 'GOOGLE')
    ) {
      throw new Error('Invalid registration ticket payload');
    }

    return {
      email: payload.email,
      method: payload.method,
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      ...(typeof payload.googleId === 'string' ? { googleId: payload.googleId } : {}),
    };
  } catch {
    throw validationError('Your registration session has expired. Verify your email again.');
  }
}

export async function signAccessToken(claims: AccessTokenClaims): Promise<string> {
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      clockTolerance: 5,
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      throw authRequired('The access token is invalid.');
    }
    return { userId: payload.sub, sessionId: payload.sid };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) {
      throw sessionRevoked('Your session has expired. Please sign in again.');
    }
    throw authRequired('The access token is invalid.');
  }
}

/**
 * The CSRF token is derived from the session id instead of being regenerated
 * on every refresh. Refresh rotation keeps the session row (and id) intact, so
 * this gives the browser one stable token for the whole session: a reload, a
 * second tab, or two concurrent refreshes can never invalidate a token that
 * another tab still holds. The keyed digest still keeps the token secret from
 * other origins (they cannot read it and cannot compute it without the key).
 */
export function deriveCsrfToken(sessionId: string): string {
  return hmacSha256Hex(env.JWT_SECRET, `marksmint:csrf:${sessionId}`);
}

/**
 * Accepts the session's current CSRF hash and, as a transition for sessions
 * created before tokens were derived, the deterministic token for the session.
 * Both belong to the same session, so allowing either does not weaken CSRF.
 */
export function verifyCsrfToken(
  sessionId: string,
  storedHash: string,
  token: string | undefined,
): boolean {
  if (!token) return false;
  const hash = sha256Hex(token);
  return safeEqualHex(hash, storedHash) || safeEqualHex(hash, sha256Hex(deriveCsrfToken(sessionId)));
}

export function refreshCookieOptions(): CookieSerializeOptions {
  return {
    path: '/api/v1/auth',
    httpOnly: true,
    sameSite: env.COOKIE_SAME_SITE,
    secure: isProduction,
    maxAge: Math.floor(REFRESH_TOKEN_TTL_MS / 1000),
  };
}

export function csrfCookieOptions(): CookieSerializeOptions {
  return {
    path: '/api/v1/auth',
    httpOnly: true,
    sameSite: env.COOKIE_SAME_SITE,
    secure: isProduction,
    maxAge: Math.floor(REFRESH_TOKEN_TTL_MS / 1000),
  };
}

/** Short-lived, script-unreadable nonce used for the Google ID-token flow. */
export function googleNonceCookieOptions(): CookieSerializeOptions {
  return {
    path: '/api/v1/auth',
    httpOnly: true,
    sameSite: env.COOKIE_SAME_SITE,
    secure: isProduction,
    maxAge: GOOGLE_NONCE_TTL_SECONDS,
  };
}

export function clearedCookieOptions(path: string): CookieSerializeOptions {
  return {
    path,
    httpOnly: path === '/api/v1/auth',
    sameSite: env.COOKIE_SAME_SITE,
    secure: isProduction,
    maxAge: 0,
  };
}
