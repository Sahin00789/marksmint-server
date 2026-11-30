import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './academic-years.schemas.js';
import * as service from './academic-years.service.js';

export const academicYearRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/academic-years',
    {
      preHandler: [app.authenticate],
      schema: { response: { 200: schemas.academicYearListResponseSchema } },
    },
    async (request, reply) => {
      return reply.send({ data: await service.listAcademicYears(authOf(request)) });
    },
  );

  r.post(
    '/academic-years',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createAcademicYearBodySchema,
        response: { 201: schemas.academicYearResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createAcademicYear(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/academic-years/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.academicYearIdParamsSchema,
        response: { 200: schemas.academicYearResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getAcademicYear(authOf(request), request.params.id) });
    },
  );

  r.patch(
    '/academic-years/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.academicYearIdParamsSchema,
        body: schemas.updateAcademicYearBodySchema,
        response: { 200: schemas.academicYearResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateAcademicYear(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/academic-years/:id/activate',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.academicYearIdParamsSchema,
        body: schemas.activateAcademicYearBodySchema,
        response: { 200: schemas.academicYearResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.activateAcademicYear(
        authOf(request),
        request.params.id,
        request.body.closeCurrent ?? false,
        request.body.reason,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/academic-years/:id/close',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.academicYearIdParamsSchema,
        body: schemas.closeAcademicYearBodySchema,
        response: { 200: schemas.academicYearResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.closeAcademicYear(
        authOf(request),
        request.params.id,
        request.body.reason,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/academic-years/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.academicYearIdParamsSchema,
        body: schemas.deleteAcademicYearBodySchema,
        response: { 200: schemas.deleteAcademicYearResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.deleteAcademicYear(
        authOf(request),
        request.params.id,
        request.body.name,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/academic-years/:fromId/promotion/preview',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.promotionFromParamsSchema,
        body: schemas.promotionPreviewBodySchema,
        response: { 200: schemas.promotionPreviewResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.previewPromotion(
        authOf(request),
        request.params.fromId,
        request.body.toAcademicYearId,
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/academic-years/:fromId/promotion/commit',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.promotionFromParamsSchema,
        body: schemas.promotionCommitBodySchema,
        response: { 201: schemas.promotionCommitResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.commitPromotion(
        authOf(request),
        request.params.fromId,
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );
};
