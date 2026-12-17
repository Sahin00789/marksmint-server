import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Request-count limiters punish legitimate traffic: a user refreshing a page
 * or retrying after a network blip hits the same ceiling as an attacker. This
 * limiter only counts *failed* responses (4xx, excluding our own 429), so
 * healthy requests are never throttled. It is meant for authentication and
 * other abuse-prone endpoints, not as a general rate limiter.
 */
interface FailureLimitOptions {
  /** Number of failed attempts allowed inside the window. */
  max: number;
  windowSeconds: number;
  /** Namespace so different endpoints cannot share a counter. */
  scope: string;
  /** Defaults to the client IP. Use an email/user key where appropriate. */
  keyGenerator?: (request: FastifyRequest) => string;
}

interface Counter {
  failures: number;
  expiresAt: number;
}

export class FailureCounterStore {
  private readonly counters = new Map<string, Counter>();
  private operations = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Seconds to wait before retrying, or null when the request may proceed. */
  rejectFor(key: string, max: number, windowSeconds: number): number | null {
    const timestamp = this.now();
    this.prune(timestamp);
    const counter = this.counters.get(key);
    if (!counter || counter.expiresAt <= timestamp) return null;
    if (counter.failures < max) return null;
    return Math.max(1, Math.ceil((counter.expiresAt - timestamp) / 1_000));
  }

  recordFailure(key: string, windowSeconds: number): void {
    const timestamp = this.now();
    this.prune(timestamp);
    const existing = this.counters.get(key);
    if (existing && existing.expiresAt > timestamp) {
      existing.failures += 1;
      return;
    }
    this.counters.set(key, {
      failures: 1,
      expiresAt: timestamp + windowSeconds * 1_000,
    });
  }

  clear(): void {
    this.counters.clear();
  }

  private prune(timestamp: number): void {
    this.operations += 1;
    if (this.operations % 128 !== 0) return;
    for (const [key, counter] of this.counters) {
      if (counter.expiresAt <= timestamp) this.counters.delete(key);
    }
  }
}

export const failureCounters = new FailureCounterStore();

function optionsOf(request: FastifyRequest): FailureLimitOptions | undefined {
  return request.routeOptions.config?.failureLimit;
}

function keyOf(request: FastifyRequest, options: FailureLimitOptions): string {
  const identity = options.keyGenerator?.(request) ?? request.ip;
  return `${options.scope}:${identity}`;
}

function rateLimitReply(reply: FastifyReply, request: FastifyRequest, retryAfter: number) {
  reply.header('Retry-After', String(retryAfter));
  return reply.code(429).send({
    error: {
      code: 'RATE_LIMITED',
      message: `Too many failed attempts. Please wait ${retryAfter} seconds before trying again.`,
      details: { retryAfterSeconds: retryAfter },
      requestId: request.id,
    },
  });
}

/** Attach hooks to the root instance so every module's routes inherit them. */
export function registerFailureLimit(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    const options = optionsOf(request);
    if (!options) return;
    const retryAfter = failureCounters.rejectFor(
      keyOf(request, options),
      options.max,
      options.windowSeconds,
    );
    if (retryAfter !== null) {
      return rateLimitReply(reply, request, retryAfter);
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    const options = optionsOf(request);
    if (!options) return;
    // 429 is our own rejection: counting it would silently extend the ban.
    // 5xx is a server fault, never the caller's fault.
    if (reply.statusCode < 400 || reply.statusCode >= 500 || reply.statusCode === 429) return;
    failureCounters.recordFailure(keyOf(request, options), options.windowSeconds);
  });
}
