import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './grading.schemas.js';
import * as service from './grading.service.js';

export const gradingRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/grading-schemes',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.listGradingSchemesQuerySchema,
        response: { 200: schemas.gradingSchemeListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listGradingSchemes(authOf(request), request.query.status),
      });
    },
  );

  r.post(
    '/grading-schemes',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createGradingSchemeBodySchema,
        response: { 201: schemas.gradingSchemeResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createGradingScheme(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/grading-schemes/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.gradingSchemeIdParamsSchema,
        response: { 200: schemas.gradingSchemeResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.getGradingScheme(authOf(request), request.params.id),
      });
    },
  );

  r.patch(
    '/grading-schemes/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.gradingSchemeIdParamsSchema,
        body: schemas.updateGradingSchemeBodySchema,
        response: { 200: schemas.gradingSchemeResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateGradingScheme(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/grading-schemes/:id/set-default',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.gradingSchemeIdParamsSchema,
        response: { 200: schemas.gradingSchemeResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.setDefaultGradingScheme(
        authOf(request),
        request.params.id,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

};
