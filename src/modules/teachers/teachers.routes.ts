import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './teachers.schemas.js';
import * as service from './teachers.service.js';

export const teacherRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/teachers',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.listTeachersQuerySchema,
        response: { 200: schemas.teacherListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.listTeachers(authOf(request), request.query);
      return reply.send({ data: result.rows, meta: result.meta });
    },
  );

  r.post(
    '/teachers',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        body: schemas.createTeacherBodySchema,
        response: { 201: schemas.createTeacherResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createTeacher(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/teachers/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        response: { 200: schemas.teacherDetailResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getTeacher(authOf(request), request.params.id) });
    },
  );

  r.patch(
    '/teachers/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        body: schemas.updateTeacherBodySchema,
        response: { 200: schemas.teacherResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateTeacher(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/teachers/:id/deactivate',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        body: schemas.teacherReasonBodySchema,
        response: { 200: schemas.teacherResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.deactivateTeacher(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/teachers/:id/reactivate',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        body: schemas.teacherReasonBodySchema,
        response: { 200: schemas.teacherResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.reactivateTeacher(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/teachers/:id/revoke-sessions',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        body: schemas.teacherReasonBodySchema,
      },
    },
    async (request, reply) => {
      await service.revokeTeacherSessions(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.code(204).send();
    },
  );

  r.get(
    '/teachers/:id/assignments',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.teacherIdParamsSchema,
        querystring: schemas.teacherAssignmentsQuerySchema,
        response: { 200: schemas.teacherAssignmentsResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.getTeacherAssignments(
          authOf(request),
          request.params.id,
          request.query.academicYearId,
        ),
      });
    },
  );
};
