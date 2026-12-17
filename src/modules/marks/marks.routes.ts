import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf, requestMeta } from '../../shared/http.js';
import { uuidSchema } from '../../shared/validation.js';
import * as schemas from './marks.schemas.js';
import * as service from './marks.service.js';

const idParamsSchema = z.object({ id: uuidSchema });
const requestIdParamsSchema = z.object({ id: uuidSchema, requestId: uuidSchema });

export const markRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/marks',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.markListQuerySchema,
        response: { 200: schemas.markListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.listMarks(authOf(request), request.query);
      return reply.send({ data: result.rows, meta: result.meta });
    },
  );

  r.get(
    '/marks/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        response: { 200: schemas.markDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.getMark(authOf(request), request.params.id);
      return reply.send({ data });
    },
  );

  r.patch(
    '/marks/:id/entry-window',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.entryWindowBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.setMarkEntryWindow(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.patch(
    '/marks/:id/entries',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        body: schemas.updateEntriesBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.updateEntries(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/submit',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        body: schemas.submitBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.submitMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/verify',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.verifyBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.verifyMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/complete',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.completeBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.completeMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/reject',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.rejectBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.rejectMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/reopen',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.reopenBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.reopenMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/correct',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.correctBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.correctMark(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/update-requests',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        body: schemas.createUpdateRequestBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.createUpdateRequest(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.get(
    '/marks/:id/update-requests',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.listUpdateRequests(authOf(request), request.params.id);
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/update-requests/:requestId/accept',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: requestIdParamsSchema,
        body: schemas.decideUpdateRequestBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.acceptUpdateRequest(
        authOf(request),
        request.params.id,
        request.params.requestId,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marks/:id/update-requests/:requestId/reject',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: requestIdParamsSchema,
        body: schemas.rejectUpdateRequestBodySchema,
        response: { 200: schemas.markMutationResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.rejectUpdateRequest(
        authOf(request),
        request.params.id,
        request.params.requestId,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/marksheets/:id/import',
    {
      preHandler: [app.authenticate],
      bodyLimit: 12 * 1024 * 1024,
      config: {
        failureLimit: { max: 10, windowSeconds: 60, scope: 'academic:marks-import' },
      },
      schema: {
        params: idParamsSchema,
        body: schemas.marksImportBodySchema,
        response: { 200: schemas.marksImportResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.importMarks(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );
};
