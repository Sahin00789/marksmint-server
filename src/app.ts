import { randomUUID } from 'node:crypto';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { appOrigins, env, isDevelopment, isTest } from './config/env.js';
import { hashIp } from './shared/crypto.js';
import { closeRedis, connectRedis } from './shared/redis.js';
import { authenticate, requireAdmin, requireVerifiedEmail } from './plugins/auth.js';
import { registerFailureLimit } from './plugins/failure-limit.js';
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

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

/** JSON/text responses above this size are compressed when the client allows it. */
const COMPRESSION_MIN_BYTES = 1_024;
/** Brotli is worth its extra CPU for larger bodies; small ones stay on gzip. */
const BROTLI_MIN_BYTES = 4_096;
const COMPRESSIBLE_TYPE = /(?:json|javascript|text\/|xml|svg)/i;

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

  // Warm the optional Redis connection while routes register; no request ever
  // waits on it because the cache helpers skip an unready client.
  connectRedis();
  app.addHook('onClose', async () => {
    await closeRedis();
  });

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

  // Built-in gzip/Brotli so large JSON payloads (rosters, result sheets) leave
  // the server much smaller without pulling in another dependency. Only applies
  // to text-like bodies, never to already-encoded or binary responses.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.method === 'HEAD') return payload;
    if (reply.getHeader('content-encoding')) return payload;
    const accept = request.headers['accept-encoding'];
    if (typeof accept !== 'string') return payload;
    const acceptsBrotli = /\bbr\b/i.test(accept);
    const acceptsGzip = /\bgzip\b/i.test(accept);
    if (!acceptsBrotli && !acceptsGzip) return payload;

    const contentType = reply.getHeader('content-type');
    if (typeof contentType !== 'string' || !COMPRESSIBLE_TYPE.test(contentType)) return payload;

    let body: Buffer;
    if (typeof payload === 'string') body = Buffer.from(payload);
    else if (Buffer.isBuffer(payload)) body = payload;
    else return payload;

    if (body.length < COMPRESSION_MIN_BYTES) return payload;

    const useBrotli = acceptsBrotli && (!acceptsGzip || body.length >= BROTLI_MIN_BYTES);
    const compressed = useBrotli
      ? await brotliAsync(body, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: body.length,
          },
        })
      : await gzipAsync(body);
    if (compressed.length >= body.length) return payload;

    reply.header('Content-Encoding', useBrotli ? 'br' : 'gzip');
    const existingVary = reply.getHeader('vary');
    if (typeof existingVary === 'string' && existingVary.length > 0) {
      if (!/\baccept-encoding\b/i.test(existingVary)) {
        reply.header('Vary', `${existingVary}, Accept-Encoding`);
      }
    } else {
      reply.header('Vary', 'Accept-Encoding');
    }
    reply.header('Content-Length', compressed.length);
    return compressed;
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
  // Failure-based limiter first: only repeated bad requests (4xx) count.
  // Called directly (not register) so the root hooks apply to every module.
  registerFailureLimit(app);
  await app.register(rateLimit, {
    global: false,
    hook: 'preHandler',
    errorResponseBuilder: (request, context) => ({
      error: {
        code: 'RATE_LIMITED',
        message: `Too many requests. Please try again in ${context.after}.`,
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
