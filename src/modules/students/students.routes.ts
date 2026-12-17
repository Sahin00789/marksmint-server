import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf, requestMeta } from '../../shared/http.js';
import * as schemas from './students.schemas.js';
import * as service from './students.service.js';

export const studentRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/students',
    {
      preHandler: [app.authenticate],
      schema: {
        querystring: schemas.studentListQuerySchema,
        response: { 200: schemas.studentListResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.listStudents(authOf(request), request.query);
      return reply.send({ data: result.rows, meta: result.meta });
    },
  );

  r.post(
    '/students',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.createStudentBodySchema,
        response: { 201: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.createStudent(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.code(201).send({ data: result });
    },
  );

  r.get(
    '/students/:id',
    {
      preHandler: [app.authenticate],
      schema: {
        params: schemas.studentIdParamsSchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({ data: await service.getStudent(authOf(request), request.params.id) });
    },
  );

  r.patch(
    '/students/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.updateStudentBodySchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateStudent(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/students/:id',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.deleteStudentBodySchema,
        response: { 200: schemas.deleteStudentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.deleteStudent(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/students/:id/photo',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.uploadStudentPhotoBodySchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.uploadStudentPhoto(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.delete(
    '/students/:id/photo',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.removeStudentPhoto(
        authOf(request),
        request.params.id,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/students/photos/bulk',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      // 50 photos × ~274 KB of base64 data plus JSON overhead.
      bodyLimit: 25 * 1024 * 1024,
      schema: {
        body: schemas.bulkStudentPhotoBodySchema,
        response: { 200: schemas.bulkStudentPhotoResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.uploadStudentPhotosBulk(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.get(
    '/students/optional-subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.classOptionalSubjectsQuerySchema,
        response: { 200: schemas.classOptionalSubjectsResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.listClassOptionalSubjects(authOf(request), request.query),
      });
    },
  );

  r.get(
    '/students/:id/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        response: { 200: schemas.studentSubjectsResponseSchema },
      },
    },
    async (request, reply) => {
      return reply.send({
        data: await service.getStudentSubjects(authOf(request), request.params.id),
      });
    },
  );

  r.put(
    '/students/:id/subjects',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.updateStudentSubjectsBodySchema,
        response: { 200: schemas.studentSubjectsResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateStudentSubjects(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.put(
    '/students/subjects/batch',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        body: schemas.updateStudentSubjectsBatchBodySchema,
        response: { 200: schemas.updateStudentSubjectsBatchResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.updateStudentSubjectsBatch(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/students/:id/deactivate',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.deactivateStudentBodySchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.deactivateStudent(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/students/import',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      bodyLimit: 12 * 1024 * 1024,
      config: {
        failureLimit: { max: 10, windowSeconds: 60, scope: 'academic:student-import' },
      },
      schema: {
        body: schemas.studentImportBodySchema,
        response: { 200: schemas.studentImportResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.importStudents(
        authOf(request),
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );

  r.post(
    '/students/:id/reactivate',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        params: schemas.studentIdParamsSchema,
        body: schemas.reactivateStudentBodySchema,
        response: { 200: schemas.studentResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await service.reactivateStudent(
        authOf(request),
        request.params.id,
        request.body,
        requestMeta(request),
      );
      return reply.send({ data: result });
    },
  );
};
