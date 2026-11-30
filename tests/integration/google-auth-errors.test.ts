import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { closeDatabase } from '../../src/db/db.js';

function cookieHeader(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) throw new Error('Nonce cookie was not set');
  return raw.split(';')[0];
}

describe('Google auth error responses', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await closeDatabase();
  });

  it.each([
    ['/api/v1/auth/login/google', { role: 'SCHOOL_ADMIN' }],
    ['/api/v1/auth/registration/google', {}],
  ])('POST %s returns the verification error instead of hanging', async (url, extra) => {
    const nonceRes = await app.inject({ method: 'GET', url: '/api/v1/auth/google/nonce' });
    const nonce = nonceRes.json<{ data: { nonce: string } }>().data.nonce;

    const res = await app.inject({
      method: 'POST',
      url,
      headers: {
        cookie: cookieHeader(nonceRes.headers['set-cookie']),
        'content-type': 'application/json',
      },
      payload: { idToken: 'x'.repeat(200), nonce, ...extra },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(nonceRes.headers['set-cookie']).toBeDefined();
    expect(res.headers['set-cookie']).toMatch(/mm_google_nonce=;/);
  }, 5_000);
});
