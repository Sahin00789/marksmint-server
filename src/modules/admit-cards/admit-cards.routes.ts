import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf } from '../../shared/http.js';
import * as schemas from './admit-cards.schemas.js';
import * as service from './admit-cards.service.js';

export const admitCardRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const guard = [app.authenticate, app.requireAdmin];

  r.get(
    '/admit-cards/classes',
    {
      preHandler: guard,
      schema: {
        querystring: schemas.admitCardSelectionQuerySchema.pick({ examinationId: true }),
        response: { 200: schemas.admitCardClassListResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.listClasses(
        authOf(request),
        request.query.examinationId,
      );
      return reply.send({ data });
    },
  );

  r.get(
    '/admit-cards/preview',
    {
      preHandler: guard,
      schema: {
        querystring: schemas.admitCardSelectionQuerySchema,
        response: { 200: schemas.admitCardBundleResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.buildBundle(
        authOf(request),
        request.query.examinationId,
        request.query.classId,
      );
      return reply.send({ data });
    },
  );
};
