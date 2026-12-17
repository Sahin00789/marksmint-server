import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './co-scholastic.schemas.js';
import * as service from './co-scholastic.service.js';

export const coScholasticRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  /* ── Catalogue ── */

  r.get(
    '/co-scholastic-activities',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.listCoScholasticActivitiesQuerySchema,
        response: { 200: schemas.coScholasticActivityListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.listActivities(authOf(request), request.query);
      return reply.send({ data: result.rows, meta: result.meta });
    },
  );

  r.post(
    '/co-scholastic-activities',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createCoScholasticActivityBodySchema,
        response: { 201: schemas.coScholasticActivityResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createActivity(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/co-scholastic-activities/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.coScholasticActivityIdParamsSchema,
        response: { 200: schemas.coScholasticActivityResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.getActivity(authOf(request), request.params.id),
      });
    },
  );

  r.patch(
    '/co-scholastic-activities/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.coScholasticActivityIdParamsSchema,
        body: schemas.updateCoScholasticActivityBodySchema,
        response: { 200: schemas.coScholasticActivityResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateActivity(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  /* ── Class assignments ── */

  r.get(
    '/classes/:id/co-scholastic-activities',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.classIdParamsSchema,
        querystring: schemas.listClassCoScholasticActivitiesQuerySchema,
        response: { 200: schemas.classCoScholasticActivityListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listClassActivities(
          authOf(request),
          request.params.id,
          request.query.academicYearId,
        ),
      });
    },
  );

  r.post(
    '/classes/:id/co-scholastic-activities',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.createClassCoScholasticActivityBodySchema,
        response: { 201: schemas.classCoScholasticActivityResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createClassActivity(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.put(
    '/classes/:id/co-scholastic-activities',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.saveClassCoScholasticActivitiesBodySchema,
        response: { 200: schemas.classCoScholasticActivityListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.saveClassActivities(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.patch(
    '/class-co-scholastic-activities/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classCoScholasticActivityIdParamsSchema,
        body: schemas.updateClassCoScholasticActivityBodySchema,
        response: { 200: schemas.classCoScholasticActivityResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateClassActivity(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/class-co-scholastic-activities/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: { params: schemas.classCoScholasticActivityIdParamsSchema },
    },
    async (request, reply) => {
      await service.deleteClassActivity(authOf(request), request.params.id, requestMeta(request));
      return reply.code(204).send();
    },
  );

  /* ── Per-student records ── */

  r.get(
    '/classes/:id/co-scholastic-records',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.classIdParamsSchema,
        querystring: schemas.listStudentCoScholasticRecordsQuerySchema,
        response: { 200: schemas.studentCoScholasticRecordListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listStudentRecords(
          authOf(request),
          request.params.id,
          request.query.academicYearId,
        ),
      });
    },
  );

  r.post(
    '/classes/:id/co-scholastic-records',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      config: {
        failureLimit: { max: 20, windowSeconds: 60, scope: 'academic:co-scholastic-save' },
      },
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.saveStudentCoScholasticRecordsBodySchema,
        response: { 200: schemas.saveStudentCoScholasticRecordsResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.saveStudentRecords(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );
};
