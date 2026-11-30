import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { closeDatabase, sqlClient } from '../../src/db/db.js';
import { issueRegistrationTicket } from '../../src/modules/auth/auth.tokens.js';

const TENANT_TABLES = [
  'academic_years',
  'auth_tokens',
  'class_subjects',
  'classes',
  'exam_hall_rooms',
  'grading_scheme_bands',
  'grading_schemes',
  'school_settings',
  'student_subject_registrations',
  'students',
  'subjects',
  'teacher_subject_assignments',
  'user_sessions',
  'users',
] as const;

const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
const email = `sessions-${suffix}@example.test`;
const deviceId = `device-${suffix}`;

function cookieValue(header: string | string[] | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const values = Array.isArray(header) ? header : [header];
  for (const value of values) {
    const match = value.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    if (match) return decodeURIComponent(match[1]!);
  }
  return undefined;
}

interface SessionResult {
  accessToken: string;
  csrfToken: string;
  refreshToken: string;
}

describe('Same-device session replacement', () => {
  let app: FastifyInstance;
  let schoolId: string;

  async function inject(options: InjectOptions) {
    return app.inject({ ...options, headers: { ...(options.headers ?? {}) } });
  }

  async function login(): Promise<SessionResult> {
    const start = await inject({
      method: 'POST',
      url: '/api/v1/auth/login/email/start',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email, role: 'SCHOOL_ADMIN' }),
    });
    expect(start.statusCode).toBe(200);
    const started = start.json<{
      data: { challengeToken: string; devCode?: string };
    }>();
    expect(started.data.devCode).toBeDefined();

    const verify = await inject({
      method: 'POST',
      url: '/api/v1/auth/login/email/verify',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
      },
      payload: JSON.stringify({
        challengeToken: started.data.challengeToken,
        code: started.data.devCode,
        role: 'SCHOOL_ADMIN',
        deviceId,
      }),
    });
    expect(verify.statusCode).toBe(200);
    const payload = verify.json<{ data: { accessToken: string; csrfToken: string } }>();
    const refreshToken = cookieValue(verify.headers['set-cookie'], 'mm_refresh');
    expect(refreshToken).toBeDefined();
    return {
      accessToken: payload.data.accessToken,
      csrfToken: payload.data.csrfToken,
      refreshToken: refreshToken!,
    };
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const registrationToken = await issueRegistrationTicket({ email, method: 'EMAIL_OTP' });
    const response = await inject({
      method: 'POST',
      url: '/api/v1/auth/register-school',
      headers: { 'content-type': 'application/json', 'x-device-id': deviceId },
      payload: JSON.stringify({
        registrationToken,
        schoolName: `Sessions ${suffix}`,
        slug: `sessions-${suffix}`,
        adminFullName: 'Session Admin',
        email,
        addressLine1: '12 Test Street',
        city: 'Test District',
        district: 'Test District',
        block: 'Test Block',
        state: 'Test State',
        postalCode: '700001',
        acceptTerms: true,
      }),
    });
    expect(response.statusCode).toBe(201);
    schoolId = response.json<{ data: { school: { id: string } } }>().data.school.id;
  });

  afterAll(async () => {
    await app.close();
    await sqlClient.begin(async (sql) => {
      await sql`set local session_replication_role = replica`;
      for (const table of TENANT_TABLES) {
        await sql.unsafe(`delete from "${table}" where school_id = any($1)`, [[schoolId]]);
      }
      await sql.unsafe('delete from schools where id = any($1)', [[schoolId]]);
    });
    await closeDatabase();
  });

  it('kills the previous access and refresh tokens on a new sign-in with the same device', async () => {
    const first = await login();
    const second = await login();

    const firstMe = await inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${first.accessToken}` },
    });
    expect(firstMe.statusCode).toBe(401);

    const secondMe = await inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${second.accessToken}` },
    });
    expect(secondMe.statusCode).toBe(200);

    const staleRefresh = await inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        origin: env.APP_ORIGIN,
        'x-device-id': deviceId,
        'x-csrf-token': first.csrfToken,
        cookie: `mm_refresh=${first.refreshToken}`,
      },
    });
    expect(staleRefresh.statusCode).toBe(401);
  });

  it('keeps the current access token valid across a refresh rotation', async () => {
    const session = await login();
    const refreshed = await inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        origin: env.APP_ORIGIN,
        'x-device-id': deviceId,
        'x-csrf-token': session.csrfToken,
        cookie: `mm_refresh=${session.refreshToken}`,
      },
    });
    expect(refreshed.statusCode).toBe(200);

    const me = await inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    expect(me.statusCode).toBe(200);
  });
});
