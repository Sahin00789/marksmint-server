import type { FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { AuthContext } from '../modules/auth/auth.types.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
    ipHash: string | null;
  }

  interface FastifyContextConfig {
    /** Failed-response limiter; unlike rateLimit, successful calls are free. */
    failureLimit?: {
      max: number;
      windowSeconds: number;
      scope: string;
      keyGenerator?: (request: FastifyRequest) => string;
    };
  }

  interface FastifyInstance {
    authenticate: preHandlerHookHandler;
    requireAdmin: preHandlerHookHandler;
    requireVerifiedEmail: preHandlerHookHandler;
  }
}
