import type { preHandlerHookHandler } from 'fastify';
import type { AuthContext } from '../modules/auth/auth.types.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
    ipHash: string | null;
  }

  interface FastifyInstance {
    authenticate: preHandlerHookHandler;
    requireAdmin: preHandlerHookHandler;
    requireVerifiedEmail: preHandlerHookHandler;
  }
}
