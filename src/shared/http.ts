import type { FastifyRequest } from 'fastify';
import { authRequired } from './errors.js';
import type { AuthContext } from '../modules/auth/auth.types.js';
import type { RequestMeta } from '../modules/auth/auth.service.js';

export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw authRequired();
  return request.auth;
}

export function requestMeta(request: FastifyRequest): RequestMeta {
  return {
    requestId: request.id,
    ipHash: request.ipHash,
    userAgent: request.headers['user-agent'] ?? null,
  };
}
