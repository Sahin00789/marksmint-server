import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './hall-plan.schemas.js';
import * as service from './hall-plan.service.js';

export const hallPlanRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/hall-plan/rooms',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.hallPlanListQuerySchema,
        response: { 200: schemas.examHallRoomListResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listRooms(authOf(request), request.query.examinationId),
      });
    },
  );

  r.post(
    '/hall-plan/rooms',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createExamHallRoomBodySchema,
        response: { 201: schemas.examHallRoomResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createRoom(authOf(request), request.body, requestMeta(request));
      return reply.code(201).send({ data: result });
    },
  );

  r.patch(
    '/hall-plan/rooms/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.examHallRoomIdParamsSchema,
        body: schemas.updateExamHallRoomBodySchema,
        response: { 200: schemas.examHallRoomResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateRoom(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/hall-plan/rooms/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.examHallRoomIdParamsSchema,
        response: { 200: schemas.deleteExamHallRoomResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.deleteRoom(authOf(request), request.params.id, requestMeta(request));
      return reply.send({ data: result });
    },
  );
};
