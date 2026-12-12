import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { assertTrustedOrigin, clearSessionCookies, sessionCookies } from '../../plugins/auth.js';
import { generateOpaqueToken } from '../../shared/crypto.js';
import { AppError, authRequired } from '../../shared/errors.js';
import type { AuthContext } from './auth.types.js';
import * as schemas from './auth.schemas.js';
import * as service from './auth.service.js';
import * as postalService from './postal.service.js';
import {
  GOOGLE_NONCE_COOKIE,
  REFRESH_COOKIE,
  clearedCookieOptions,
  googleNonceCookieOptions,
} from './auth.tokens.js';

function meta(request: FastifyRequest) {
  return {
    requestId: request.id,
    ipHash: request.ipHash,
    userAgent: request.headers['user-agent'] ?? null,
  };
}

function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw authRequired();
  return request.auth;
}

function csrfHeader(request: FastifyRequest): string | undefined {
  const value = request.headers['x-csrf-token'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** A rejected refresh must not leave a stale cookie that retries forever. */
function clearSessionCookiesOnSessionError(reply: FastifyReply, error: unknown): void {
  if (error instanceof AppError && error.code === 'AUTH_SESSION_REVOKED') {
    clearSessionCookies(reply);
  }
}

const ipKey = (request: FastifyRequest) => request.ip;

const emailKey = (request: FastifyRequest) => {
  const body = request.body as { email?: unknown } | undefined;
  return typeof body?.email === 'string' ? body.email.toLowerCase() : request.ip;
};

export const authRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/auth/registration/postal-lookup',
    {
      schema: {
        querystring: schemas.postalLookupQuerySchema,
        response: { 200: schemas.postalLookupResponseSchema },
      },
      config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await postalService.lookupPostalOffices(request.query.pincode);
      return reply.send({ data: result });
    },
  );

  r.post(
    '/auth/registration/email/start',
    {
      schema: {
        body: schemas.registrationEmailStartBodySchema,
        response: { 200: schemas.registrationEmailStartResponseSchema },
      },
      config: { rateLimit: { max: 5, timeWindow: '1 hour', keyGenerator: emailKey } },
    },
    async (request, reply) => {
      const result = await service.startRegistrationEmailVerification(request.body.email);
      return reply.send({ data: { sent: true as const, ...result } });
    },
  );

  r.post(
    '/auth/registration/email/verify',
    {
      schema: {
        body: schemas.registrationEmailVerifyBodySchema,
        response: { 200: schemas.registrationEmailVerifyResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await service.verifyRegistrationEmailCode(
        request.body.challengeToken,
        request.body.code,
      );
      return reply.send({ data: result });
    },
  );

  /** One-time, script-unreadable nonce bound to the Google ID-token callback. */
  r.get(
    '/auth/google/nonce',
    {
      schema: { response: { 200: schemas.googleNonceResponseSchema } },
      config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const { token: nonce } = generateOpaqueToken();
      reply.setCookie(GOOGLE_NONCE_COOKIE, nonce, googleNonceCookieOptions());
      reply.header('Cache-Control', 'no-store');
      return reply.send({ data: { nonce } });
    },
  );

  r.post(
    '/auth/registration/google',
    {
      schema: {
        body: schemas.registrationGoogleBodySchema,
        response: { 200: schemas.registrationGoogleResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await service
        .verifyRegistrationGoogleCode(
          request.body.idToken,
          request.body.nonce,
          request.cookies[GOOGLE_NONCE_COOKIE],
        )
        .finally(() => {
          // Do not return the reply here: FastifyReply is thenable, so returning
          // it from a .finally() callback makes the promise wait for the reply
          // to be sent, which deadlocks the handler.
          reply.clearCookie(GOOGLE_NONCE_COOKIE, clearedCookieOptions('/api/v1/auth'));
        });
      return reply.send({ data: result });
    },
  );

  /** Live name/branch availability while the registration form is being filled. */
  r.get(
    '/auth/registration/school-identity',
    {
      schema: {
        querystring: schemas.schoolIdentityQuerySchema,
        response: { 200: schemas.schoolIdentityResponseSchema },
      },
      config: { rateLimit: { max: 300, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await service.checkSchoolIdentity(
        request.query.schoolName,
        request.query.branchName,
      );
      return reply.header('Cache-Control', 'no-store').send({ data: result });
    },
  );

  r.post(
    '/auth/register-school',
    {
      schema: { body: schemas.registerSchoolBodySchema, response: { 201: schemas.authResponseSchema } },
      config: { rateLimit: { max: 3, timeWindow: '1 hour', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await service.registerSchool(
        request.body,
        meta(request),
        request.headers['x-device-id'] as string | undefined,
      );
      const { refreshToken, ...payload } = result;
      sessionCookies(reply, { refreshToken, csrfToken: result.csrfToken });
      return reply.code(201).send({ data: payload });
    },
  );

  r.post(
    '/auth/login/email/start',
    {
      schema: {
        body: schemas.loginEmailStartBodySchema,
        response: { 200: schemas.loginEmailStartResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 hour', keyGenerator: emailKey } },
    },
    async (request, reply) => {
      const result = await service.startLoginEmailOtp(request.body.email, request.body.role);
      return reply.send({ data: result });
    },
  );

  r.post(
    '/auth/login/email/verify',
    {
      schema: {
        body: schemas.loginEmailVerifyBodySchema,
        response: { 200: schemas.authResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const deviceId =
        request.body.deviceId || (request.headers['x-device-id'] as string | undefined);
      const result = await service.verifyLoginEmailOtp(
        { ...request.body, deviceId },
        meta(request),
      );
      const { refreshToken, ...payload } = result;
      sessionCookies(reply, { refreshToken, csrfToken: result.csrfToken });
      return reply.send({ data: payload });
    },
  );

  r.post(
    '/auth/login/google',
    {
      schema: {
        body: schemas.loginGoogleBodySchema,
        response: { 200: schemas.authResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const deviceId =
        request.body.deviceId || (request.headers['x-device-id'] as string | undefined);
      const result = await service
        .loginWithGoogle(
          { ...request.body, deviceId },
          meta(request),
          request.cookies[GOOGLE_NONCE_COOKIE],
        )
        .finally(() => {
          // Do not return the reply here: FastifyReply is thenable, so returning
          // it from a .finally() callback makes the promise wait for the reply
          // to be sent, which deadlocks the handler.
          reply.clearCookie(GOOGLE_NONCE_COOKIE, clearedCookieOptions('/api/v1/auth'));
        });
      const { refreshToken, ...payload } = result;
      sessionCookies(reply, { refreshToken, csrfToken: result.csrfToken });
      return reply.send({ data: payload });
    },
  );

  r.post(
    '/auth/refresh',
    {
      schema: { response: { 200: schemas.tokensResponseSchema } },
      config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      assertTrustedOrigin(request);
      const deviceId = request.headers['x-device-id'] as string | undefined;
      const result = await service
        .refresh(
          request.cookies[REFRESH_COOKIE],
          csrfHeader(request),
          meta(request),
          deviceId,
        )
        .catch((error: unknown) => {
          clearSessionCookiesOnSessionError(reply, error);
          throw error;
        });
      sessionCookies(reply, { refreshToken: result.refreshToken, csrfToken: result.csrfToken });
      return reply.send({
        data: {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          csrfToken: result.csrfToken,
        },
      });
    },
  );

  // Bootstraps an in-memory session after a full page reload. The refresh
  // cookie is SameSite=Strict and the Origin is checked. The response includes
  // the profile (user, school, active year, permissions) so the client can
  // render the workspace without a second /auth/me round trip.
  r.post(
    '/auth/refresh/bootstrap',
    {
      schema: { response: { 200: schemas.bootstrapResponseSchema } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      assertTrustedOrigin(request);
      const deviceId = request.headers['x-device-id'] as string | undefined;
      const result = await service
        .refresh(
          request.cookies[REFRESH_COOKIE],
          undefined,
          meta(request),
          deviceId,
          { skipCsrf: true, includeProfile: true },
        )
        .catch((error: unknown) => {
          clearSessionCookiesOnSessionError(reply, error);
          throw error;
        });
      sessionCookies(reply, { refreshToken: result.refreshToken, csrfToken: result.csrfToken });
      return reply.send({
        data: {
          accessToken: result.accessToken,
          expiresIn: result.expiresIn,
          csrfToken: result.csrfToken,
          profile: result.profile,
        },
      });
    },
  );

  r.post(
    '/auth/logout',
    {
      preHandler: [app.authenticate],
      config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      assertTrustedOrigin(request);
      await service.logout(
        authOf(request),
        request.cookies[REFRESH_COOKIE],
        csrfHeader(request),
        meta(request),
      );
      clearSessionCookies(reply);
      return reply.code(204).send();
    },
  );

  r.get(
    '/auth/me',
    {
      preHandler: [app.authenticate],
      schema: { response: { 200: schemas.meResponseSchema } },
    },
    async (request, reply) => {
      const result = await service.me(authOf(request));
      return reply.send({ data: result });
    },
  );

  r.patch(
    '/auth/me',
    {
      preHandler: [app.authenticate],
      // Profile images arrive as data URLs and are stored on Cloudinary by the server.
      bodyLimit: 4 * 1024 * 1024,
      schema: {
        body: schemas.updateProfileBodySchema,
        response: { 200: schemas.profileResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateProfile(authOf(request), request.body, meta(request));
      return reply.send({ data: result });
    },
  );

  r.post(
    '/auth/verify-email',
    {
      schema: {
        body: schemas.verifyEmailBodySchema,
        response: { 200: schemas.verifyEmailResponseSchema },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const result = await service.verifyEmail(request.body.token, meta(request));
      return reply.send({ data: result });
    },
  );

  r.post(
    '/auth/resend-verification',
    {
      schema: { body: schemas.emailOnlyBodySchema },
      config: { rateLimit: { max: 3, timeWindow: '1 hour', keyGenerator: emailKey } },
    },
    async (request, reply) => {
      await service.resendVerification(request.body.email, meta(request));
      return reply.code(202).send({ data: { accepted: true } });
    },
  );

  r.get(
    '/auth/sessions',
    {
      preHandler: [app.authenticate],
      schema: { response: { 200: schemas.sessionsResponseSchema } },
    },
    async (request, reply) => {
      const result = await service.listSessions(authOf(request));
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/auth/sessions/:id',
    {
      preHandler: [app.authenticate],
      schema: { params: schemas.sessionParamsSchema },
      config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const auth = authOf(request);
      await service.revokeSession(auth, request.params.id, meta(request));
      if (request.params.id === auth.sessionId) {
        clearSessionCookies(reply);
      }
      return reply.code(204).send();
    },
  );

  r.post(
    '/auth/revoke-sessions',
    {
      preHandler: [app.authenticate],
      schema: { body: schemas.revokeSessionsBodySchema },
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const auth = authOf(request);
      await service.revokeSessions(auth, request.body.scope, meta(request));
      if (request.body.scope === 'ALL') {
        clearSessionCookies(reply);
      }
      return reply.code(204).send();
    },
  );
};
