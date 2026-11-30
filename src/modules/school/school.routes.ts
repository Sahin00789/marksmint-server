import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authRequired } from '../../shared/errors.js';
import type { AuthContext } from '../auth/auth.types.js';
import * as schemas from './school.schemas.js';
import * as service from './school.service.js';

function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw authRequired();
  return request.auth;
}

function meta(request: FastifyRequest) {
  return {
    requestId: request.id,
    ipHash: request.ipHash,
    userAgent: request.headers['user-agent'] ?? null,
  };
}

export const schoolRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/school',
    {
      preHandler: [app.authenticate],
      schema: { response: { 200: schemas.schoolResponseSchema } },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getSchool(authOf(request)) });
    },
  );

  r.patch(
    '/school',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        body: schemas.updateSchoolBodySchema,
        response: { 200: schemas.schoolResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateSchool(authOf(request), request.body, meta(request));
      return reply.send({ data: result });
    },
  );

  r.patch(
    '/school/logo',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        body: schemas.updateSchoolLogoBodySchema,
        response: { 200: schemas.schoolResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateSchoolLogo(authOf(request), request.body, meta(request));
      return reply.send({ data: result });
    },
  );

  r.get(
    '/settings',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: { response: { 200: schemas.settingsResponseSchema } },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getSettings(authOf(request)) });
    },
  );

  r.patch(
    '/settings',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.updateSettingsBodySchema,
        response: { 200: schemas.settingsResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateSettings(authOf(request), request.body, meta(request));
      return reply.send({ data: result });
    },
  );
};
