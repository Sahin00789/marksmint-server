import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './results.schemas.js';
import * as service from './results.service.js';

const ipKey = (request: { ip: string }) => request.ip;

export const resultsPublicationRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  // Teacher dashboard: live, class-wide sheet. Not a publication endpoint —
  // it reads current marks (including drafts) and never mutates results.
  r.get(
    '/results/class-sheet',
    {
      preHandler: [app.authenticate],
      schema: { querystring: schemas.classResultSheetQuerySchema },
    },
    async (request, reply) => {
      const data = await service.getClassResultSheet(authOf(request), request.query);
      return reply.send({ data });
    },
  );

  r.get(
    '/results/publications/readiness',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { querystring: schemas.readinessQuerySchema },
    },
    async (request, reply) => {
      const data = await service.getReadiness(authOf(request), request.query);
      return reply.send({ success: true, data });
    },
  );

  r.post(
    '/results/publications/publish',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { body: schemas.publishBodySchema },
    },
    async (request, reply) => {
      const data = await service.publishExamClass(
        authOf(request),
        {
          publicationType: request.body.publicationType,
          academicYearId: request.body.academicYearId,
          classId: request.body.classId,
          examinationId: request.body.examinationId ?? null,
          accessPin: request.body.accessPin,
          disclosure: request.body.disclosure,
          reason: request.body.reason,
          idempotencyKey: request.body.idempotencyKey,
        },
        requestMeta(request),
      );
      return reply.status(201).send({ success: true, data });
    },
  );

  r.post(
    '/results/publications/:id/unpublish',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        params: schemas.publicationIdParamsSchema,
        body: schemas.unpublishBodySchema,
      },
    },
    async (request, reply) => {
      const data = await service.unpublish(
        authOf(request),
        request.params.id,
        request.body.reason,
        requestMeta(request),
      );
      return reply.send({ success: true, data });
    },
  );

  r.post(
    '/results/publications/:id/republish',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        params: schemas.publicationIdParamsSchema,
        body: schemas.republishBodySchema,
      },
    },
    async (request, reply) => {
      const data = await service.republish(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.status(201).send({ success: true, data });
    },
  );

  r.get(
    '/results/publications',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { querystring: schemas.publicationListQuerySchema },
    },
    async (request, reply) => {
      const data = await service.listPublicationRows(authOf(request), request.query);
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { params: schemas.publicationIdParamsSchema },
    },
    async (request, reply) => {
      const data = await service.getPublicationDetail(authOf(request), request.params.id);
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/versions',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { params: schemas.publicationIdParamsSchema },
    },
    async (request, reply) => {
      const data = await service.getPublicationVersions(authOf(request), request.params.id);
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/versions/:versionId/snapshots',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        params: schemas.publicationVersionParamsSchema,
        querystring: schemas.snapshotQuerySchema,
      },
    },
    async (request, reply) => {
      const data = await service.getSnapshotRows(
        authOf(request),
        request.params.id,
        request.params.versionId,
        request.query.page,
        request.query.pageSize,
      );
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/versions/:versionId/class-summary',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { params: schemas.publicationVersionParamsSchema },
    },
    async (request, reply) => {
      const data = await service.getClassSummary(
        authOf(request),
        request.params.id,
        request.params.versionId,
      );
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/versions/:versionId/subject-statistics',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: { params: schemas.publicationVersionParamsSchema },
    },
    async (request, reply) => {
      const data = await service.getSubjectStatistics(
        authOf(request),
        request.params.id,
        request.params.versionId,
      );
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/merit-list',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        params: schemas.publicationIdParamsSchema,
        querystring: schemas.meritListQuerySchema,
      },
    },
    async (request, reply) => {
      const data = await service.getMeritList(
        authOf(request),
        request.params.id,
        request.query.versionId,
        request.query.filter,
      );
      return reply.send({ success: true, data });
    },
  );

  r.get(
    '/results/publications/:id/tabulation',
    {
      preHandler: [app.authenticate, app.requireAdmin, app.requireVerifiedEmail],
      schema: {
        params: schemas.publicationIdParamsSchema,
        querystring: schemas.tabulationQuerySchema,
      },
    },
    async (request, reply) => {
      const data = await service.getTabulation(
        authOf(request),
        request.params.id,
        request.query.versionId,
        request.query.classId,
      );
      return reply.send({ success: true, data });
    },
  );
};

export const publicResultsRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/results/public/schools',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: ipKey } },
      schema: { querystring: schemas.publicDirectoryQuerySchema },
    },
    async (request, reply) => {
      const data = await service.getPublicDirectory(request.query.q);
      return reply.send({ data });
    },
  );

  r.get(
    '/results/public/options',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: ipKey } },
      schema: { querystring: schemas.publicOptionsQuerySchema },
    },
    async (request, reply) => {
      const data = await service.getPublicOptions(request.query.schoolId);
      return reply.send({ data });
    },
  );

  r.post(
    '/results/public/lookup',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipKey } },
      schema: { body: schemas.publicLookupBodySchema },
    },
    async (request, reply) => {
      const data = await service.publicLookup(request.body, requestMeta(request));
      return reply.send({ data });
    },
  );

  r.get(
    '/results/public/download/:token',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: ipKey } },
      schema: { params: schemas.downloadTokenParamsSchema },
    },
    async (request, reply) => {
      const { buffer, filename } = await service.consumeDownloadToken(
        request.params.token,
        requestMeta(request),
      );
      return reply
        .header('Cache-Control', 'no-store')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .type('application/pdf')
        .send(buffer);
    },
  );
};
