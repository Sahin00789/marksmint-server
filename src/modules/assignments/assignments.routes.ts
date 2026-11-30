import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './assignments.schemas.js';
import * as service from './assignments.service.js';

export const assignmentRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/teacher-subject-assignments',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.listSubjectAssignmentsQuerySchema,
        response: { 200: schemas.subjectAssignmentListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listSubjectAssignments(authOf(request), request.query),
      });
    },
  );

  r.post(
    '/teacher-subject-assignments',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createSubjectAssignmentBodySchema,
        response: { 201: schemas.subjectAssignmentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createSubjectAssignment(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.delete(
    '/teacher-subject-assignments/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.assignmentIdParamsSchema,
        body: schemas.revokeAssignmentBodySchema,
        response: { 200: schemas.subjectAssignmentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.revokeSubjectAssignment(
        authOf(request),
        request.params.id,
        request.body ?? {},
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );
};
