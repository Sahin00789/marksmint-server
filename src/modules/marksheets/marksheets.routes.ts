import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { authOf } from '../../shared/http.js';
import * as schemas from './marksheets.schemas.js';
import * as service from './marksheets.service.js';

/** Read-only printable marksheets prepared from published result snapshots. */
export const marksheetRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/marksheets/print/exam',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.printableQuerySchema,
        response: { 200: schemas.printableResponseSchema },
      },
    },
    async (request, reply) => {
      const { examinationId, academicYearId, classId } = request.query;
      const data = await service.getExamPrintableSheets(authOf(request), {
        examinationId: examinationId ?? '',
        academicYearId,
        classId,
      });
      return reply.send({ data });
    },
  );

  r.get(
    '/marksheets/print/overall',
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        querystring: schemas.printableQuerySchema,
        response: { 200: schemas.printableResponseSchema },
      },
    },
    async (request, reply) => {
      const { academicYearId, classId } = request.query;
      const data = await service.getOverallPrintableSheets(authOf(request), {
        academicYearId,
        classId,
      });
      return reply.send({ data });
    },
  );
};
