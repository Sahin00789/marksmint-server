import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './subjects.schemas.js';
import * as service from './subjects.service.js';

export const subjectRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/subjects',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.listSubjectsQuerySchema,
        response: { 200: schemas.subjectListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.listSubjects(authOf(request), request.query);
      return reply.send({ data: result.rows, meta: result.meta });
    },
  );

  r.post(
    '/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createSubjectBodySchema,
        response: { 201: schemas.subjectResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createSubject(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/subjects/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.subjectIdParamsSchema,
        response: { 200: schemas.subjectResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getSubject(authOf(request), request.params.id) });
    },
  );

  r.patch(
    '/subjects/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.subjectIdParamsSchema,
        body: schemas.updateSubjectBodySchema,
        response: { 200: schemas.subjectResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateSubject(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );
};
