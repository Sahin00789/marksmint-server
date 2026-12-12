import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf, requestMeta } from '../../shared/http.js';
import { uuidSchema } from '../../shared/validation.js';
import * as schemas from './examinations.schemas.js';
import * as service from './examinations.service.js';

const idParamsSchema = z.object({ id: uuidSchema });
const classParamsSchema = z.object({ id: uuidSchema, classConfigId: uuidSchema });
const teacherParamsSchema = z.object({ id: uuidSchema, teacherId: uuidSchema });
const previewQuerySchema = z.object({ classId: uuidSchema.optional() });

export const examinationRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/examinations',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.examListQuerySchema,
        response: { 200: schemas.examListResponseSchema },
      },
    },
    async (request, reply) => {
      const rows = await service.listExaminations(authOf(request), request.query);
      return reply.send({ data: rows });
    },
  );

  r.post(
    '/examinations',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createExamBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.createExamination(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.get(
    '/examinations/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.getExamination(authOf(request), request.params.id);
      return reply.send({ data });
    },
  );

  r.patch(
    '/examinations/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.updateExamBodySchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.updateExamination(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.delete(
    '/examinations/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.deleteExamBodySchema,
        response: { 200: schemas.deleteExamResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.deleteExamination(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/examinations/:id/classes',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.addClassBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.addExamClass(
        authOf(request),
        request.params.id,
        request.body.classId,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.post(
    '/examinations/:id/classes/batch',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.addClassesBatchBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.addExamClassesBatch(
        authOf(request),
        request.params.id,
        request.body.classIds,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.delete(
    '/examinations/:id/classes/:classConfigId',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: classParamsSchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.removeExamClass(
        authOf(request),
        request.params.id,
        request.params.classConfigId,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/examinations/:id/classes/:classConfigId/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: classParamsSchema,
        body: schemas.createSubjectConfigBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.createSubjectConfiguration(
        authOf(request),
        request.params.classConfigId,
        request.body,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.post(
    '/examinations/:id/subject-configurations/batch',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.createSubjectConfigsBatchBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.createSubjectConfigurationsBatch(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.patch(
    '/exam-subject-configurations/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.updateSubjectConfigBodySchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.updateSubjectConfiguration(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.patch(
    '/exam-subject-configurations/:id/deadlines',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.updateEvaluationDeadlinesBodySchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.updateEvaluationDeadlines(
        authOf(request),
        request.params.id,
        request.body,
      );
      return reply.send({ data });
    },
  );

  r.delete(
    '/examinations/:id/subject-configurations/batch',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.deleteSubjectConfigsBatchBodySchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.deleteSubjectConfigurationsBatch(
        authOf(request),
        request.params.id,
        request.body.ids,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.delete(
    '/exam-subject-configurations/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.deleteSubjectConfiguration(
        authOf(request),
        request.params.id,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.post(
    '/exam-subject-configurations/:id/teachers',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        body: schemas.addExamTeacherBodySchema,
        response: { 201: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.addExamTeacher(
        authOf(request),
        request.params.id,
        request.body.teacherId,
        requestMeta(request),
      );
      return reply.status(201).send({ data });
    },
  );

  r.delete(
    '/exam-subject-configurations/:id/teachers/:teacherId',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: teacherParamsSchema,
        response: { 200: schemas.examDetailResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.removeExamTeacher(
        authOf(request),
        request.params.id,
        request.params.teacherId,
        requestMeta(request),
      );
      return reply.send({ data });
    },
  );

  r.get(
    '/examinations/:id/progress',
    {
      preHandler: [app.authenticate],
      schema: {
        params: idParamsSchema,
        response: { 200: schemas.examProgressResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.getExamProgress(authOf(request), request.params.id);
      return reply.send({ data });
    },
  );

  r.get(
    '/examinations/:id/results/preview',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: idParamsSchema,
        querystring: previewQuerySchema,
        response: { 200: schemas.examPreviewResponseSchema },
      },
    },
    async (request, reply) => {
      const data = await service.previewExamResults(
        authOf(request),
        request.params.id,
        request.query.classId,
      );
      return reply.send({ data });
    },
  );
};
