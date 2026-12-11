import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './classes.schemas.js';
import * as service from './classes.service.js';

export const classRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/classes',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.listClassesQuerySchema,
        response: { 200: schemas.classListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listClasses(authOf(request), request.query.status),
      });
    },
  );

  r.post(
    '/classes',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createClassBodySchema,
        response: { 201: schemas.classResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createClass(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/classes/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.classIdParamsSchema,
        response: { 200: schemas.classResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getClass(authOf(request), request.params.id) });
    },
  );

  r.patch(
    '/classes/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.updateClassBodySchema,
        response: { 200: schemas.classResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateClass(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.get(
    '/classes/:id/subjects',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.classIdParamsSchema,
        querystring: schemas.listClassSubjectsQuerySchema,
        response: { 200: schemas.classSubjectListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listClassSubjects(
          authOf(request),
          request.params.id,
          request.query.academicYearId,
        ),
      });
    },
  );

  r.post(
    '/classes/:id/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.createClassSubjectBodySchema,
        response: { 201: schemas.classSubjectResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createClassSubject(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.put(
    '/classes/:id/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classIdParamsSchema,
        body: schemas.saveClassSubjectsBodySchema,
        response: { 200: schemas.classSubjectListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.saveClassSubjects(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.patch(
    '/class-subjects/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.classSubjectIdParamsSchema,
        body: schemas.updateClassSubjectBodySchema,
        response: { 200: schemas.classSubjectResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateClassSubject(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/class-subjects/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: { params: schemas.classSubjectIdParamsSchema },
    },
    async (request, reply) => {
      await service.deleteClassSubject(authOf(request), request.params.id, requestMeta(request));
      return reply.code(204).send();
    },
  );
};
