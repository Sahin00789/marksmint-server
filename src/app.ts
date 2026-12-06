import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { appOrigins, env, isDevelopment, isTest } from './config/env.js';
import { hashIp } from './shared/crypto.js';
import { authenticate, requireAdmin, requireVerifiedEmail } from './plugins/auth.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { academicYearRoutes } from './modules/academic-years/academic-years.routes.js';
import { assignmentRoutes } from './modules/assignments/assignments.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { classRoutes } from './modules/classes/classes.routes.js';
import { coScholasticRoutes } from './modules/co-scholastic/co-scholastic.routes.js';
import { examinationRoutes } from './modules/examinations/examinations.routes.js';
import { gradingRoutes } from './modules/grading/grading.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { admitCardRoutes } from './modules/admit-cards/admit-cards.routes.js';
import { hallPlanRoutes } from './modules/hall-plan/hall-plan.routes.js';
import { markRoutes } from './modules/marks/marks.routes.js';
import { marksheetRoutes } from './modules/marksheets/marksheets.routes.js';
import {
  publicResultsRoutes,
  resultsPublicationRoutes,
} from './modules/results/results.routes.js';
import { schoolRoutes } from './modules/school/school.routes.js';
import { serverStatusRoutes } from './modules/server-status/server-status.routes.js';
import { studentRoutes } from './modules/students/students.routes.js';
import { subjectRoutes } from './modules/subjects/subjects.routes.js';
import { teacherRoutes } from './modules/teachers/teachers.routes.js';

function loggerOptions(): FastifyServerOptions['logger'] {
  if (isTest) return false;
  return {
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
        'req.body.code',
        'req.body.token',
        'req.body.refreshToken',
        'req.body.csrfToken',
        'req.body.pin',
        'req.body.dateOfBirth',
        'req.body.guardianMobile',
        '*.code',
        '*.otp',
        '*.accessPin',
        '*.token',
        '*.refreshToken',
      ],
      censor: '[redacted]',
    },
    serializers: {
      req: (request: { method: string; url: string; id: string }) => ({
        method: request.method,
        url: request.url,
        id: request.id,
      }),
    },
    ...(isDevelopment
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              translateTime: 'SYS:HH:MM:ss',
              ignore: 'pid,hostname',
              singleLine: false,
            },
          },
        }
      : {}),
  };
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(),
    genReqId: () => `req_${randomUUID()}`,
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorateRequest('auth', null);
  app.decorateRequest('ipHash', null);
  app.decorate('authenticate', authenticate);
  app.decorate('requireAdmin', requireAdmin);
  app.decorate('requireVerifiedEmail', requireVerifiedEmail);

  app.addHook('onRequest', async (request) => {
    request.ipHash = hashIp(request.ip);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    if (request.url.startsWith('/api/v1/')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('Pragma', 'no-cache');
    }
    return payload;
  });

  registerErrorHandler(app);

  await app.register(cookie, { secret: env.COOKIE_SECRET });
  await app.register(websocket);
  await app.register(cors, {
    origin: appOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-CSRF-Token',
      'X-Device-Id',
      'X-Request-Id',
      'If-None-Match',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'Content-Disposition'],
    maxAge: 600,
  });
  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  await app.register(rateLimit, {
    global: false,
    hook: 'preHandler',
    errorResponseBuilder: (request) => ({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please slow down.',
        requestId: request.id,
      },
    }),
  });

  app.get('/', async () => ({ status: 'healthy', application: 'Marksmint API' }));

  await app.register(healthRoutes, { prefix: '/api/v1' });
  await app.register(serverStatusRoutes, { prefix: '/api/v1' });
  await app.register(authRoutes, { prefix: '/api/v1' });
  await app.register(schoolRoutes, { prefix: '/api/v1' });
  await app.register(academicYearRoutes, { prefix: '/api/v1' });
  await app.register(classRoutes, { prefix: '/api/v1' });
  await app.register(subjectRoutes, { prefix: '/api/v1' });
  await app.register(coScholasticRoutes, { prefix: '/api/v1' });
  await app.register(studentRoutes, { prefix: '/api/v1' });
  await app.register(teacherRoutes, { prefix: '/api/v1' });
  await app.register(assignmentRoutes, { prefix: '/api/v1' });
  await app.register(gradingRoutes, { prefix: '/api/v1' });
  await app.register(examinationRoutes, { prefix: '/api/v1' });
  await app.register(markRoutes, { prefix: '/api/v1' });
  await app.register(marksheetRoutes, { prefix: '/api/v1' });
  await app.register(admitCardRoutes, { prefix: '/api/v1' });
  await app.register(hallPlanRoutes, { prefix: '/api/v1' });
  await app.register(resultsPublicationRoutes, { prefix: '/api/v1' });
  await app.register(publicResultsRoutes, { prefix: '/api/v1' });

  return app;
}
