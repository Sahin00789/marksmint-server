import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { closeDatabase, db, sqlClient } from '../../src/db/db.js';
import { users } from '../../src/db/schema/index.js';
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

interface Registered {
  accessToken: string;
  user: { id: string; email: string };
  school: { id: string; slug: string };
}

const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();

function randomIp(): string {
  const octet = () => Math.floor(Math.random() * 253) + 1;
  return `10.${octet()}.${octet()}.${octet()}`;
}

describe('Stage 2 and 3 API', () => {
  let app: FastifyInstance;
  let schoolA: Registered;
  let schoolB: Registered;
  let tokenA: string;
  let tokenB: string;
  let yearA: string;
  let classA: string;
  let subjectA: string;
  let teacherA: string;

  async function call(
    method: HTTPMethods,
    url: string,
    options: { token?: string; body?: unknown; ip?: string } = {},
  ) {
    const response = await app.inject({
      method,
      url: `/api/v1${url}`,
      remoteAddress: options.ip ?? randomIp(),
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(options.body ? { payload: JSON.stringify(options.body) } : {}),
    });
    let body: Record<string, unknown> = {};
    try {
      body = response.json() as Record<string, unknown>;
    } catch {
      body = {};
    }
    return { status: response.statusCode, body };
  }

  async function register(label: string): Promise<Registered> {
    const email = `${label}-${suffix}@example.test`;
    const registrationToken = await issueRegistrationTicket({ email, method: 'EMAIL_OTP' });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register-school',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        registrationToken,
        schoolName: `${label} ${suffix}`,
        slug: `${label}-${suffix}`,
        adminFullName: `Admin ${label}`,
        email,
        addressLine1: '12 Test Street',
        addressLine2: 'Test Post Office',
        city: 'Test District',
        district: 'Test District',
        block: 'Test Block',
        state: 'Test State',
        postalCode: '700001',
        timezone: 'Asia/Kolkata',
        acceptTerms: true,
      }),
    });
    expect(response.statusCode).toBe(201);
    const payload = response.json() as { data: Registered };
    return payload.data;
  }

  function errorCode(body: Record<string, unknown>): string | undefined {
    const error = body.error as { code?: string } | undefined;
    return error?.code;
  }

  async function removeTestTenants(ids: string[]) {
    const safeIds = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (safeIds.length === 0) return;
    try {
      await sqlClient.begin(async (sql) => {
        await sql`set local session_replication_role = replica`;
        for (const table of TENANT_TABLES) {
          await sql.unsafe(`delete from "${table}" where school_id = any($1)`, [safeIds]);
        }
        await sql.unsafe('delete from schools where id = any($1)', [safeIds]);
      });
    } catch (error) {
      console.error('Test tenant cleanup failed', error);
    }
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    schoolA = await register('alpha');
    schoolB = await register('beta');
    tokenA = schoolA.accessToken;
    tokenB = schoolB.accessToken;

    // Teacher creation is intentionally blocked until the admin verifies email.
    await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, schoolA.user.id));

    const yearResponse = await call('POST', '/academic-years', {
      token: tokenA,
      body: {
        name: `Year ${suffix}`,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'ACTIVE',
      },
    });
    expect(yearResponse.status).toBe(201);
    yearA = (yearResponse.body.data as { id: string }).id;

    const classResponse = await call('POST', '/classes', {
      token: tokenA,
      body: { name: `Class ${suffix}`, level: 5 },
    });
    expect(classResponse.status).toBe(201);
    classA = (classResponse.body.data as { id: string }).id;

    const subjectResponse = await call('POST', '/subjects', {
      token: tokenA,
      body: { name: 'Mathematics', code: `S${suffix.slice(-6)}` },
    });
    expect(subjectResponse.status).toBe(201);
    subjectA = (subjectResponse.body.data as { id: string }).id;

    const curriculum = await call('POST', `/classes/${classA}/subjects`, {
      token: tokenA,
      body: { academicYearId: yearA, subjectId: subjectA },
    });
    expect(curriculum.status).toBe(201);

    const teacherResponse = await call('POST', '/teachers', {
      token: tokenA,
      body: {
        fullName: 'Test Teacher',
        email: `teacher-${suffix}@example.test`,
      },
    });
    expect(teacherResponse.status).toBe(201);
    teacherA = (teacherResponse.body.data as { id: string }).id;
    await db.update(users).set({ status: 'ACTIVE' }).where(eq(users.id, teacherA));
  });

  afterAll(async () => {
    await app.close();
    await removeTestTenants([schoolA?.school.id, schoolB?.school.id].filter(Boolean) as string[]);
    await closeDatabase();
  });

  it('rejects unauthenticated access to tenant data', async () => {
    const response = await call('GET', '/students');
    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('AUTH_REQUIRED');
  });

  it('updates the signed-in profile and the school motto', async () => {
    const profile = await call('PATCH', '/auth/me', {
      token: tokenA,
      body: { fullName: 'Renamed Admin', phone: '9876543210' },
    });
    expect(profile.status).toBe(200);
    const summary = profile.body.data as { fullName: string; phone: string | null };
    expect(summary.fullName).toBe('Renamed Admin');
    expect(summary.phone).toBe('9876543210');

    const school = await call('PATCH', '/school', {
      token: tokenA,
      body: { motto: 'Learn · Serve · Excel' },
    });
    expect(school.status).toBe(200);
    expect((school.body.data as { motto: string | null }).motto).toBe('Learn · Serve · Excel');

    const rejected = await call('PATCH', '/school', {
      token: tokenA,
      body: { motto: 'first line\nsecond line' },
    });
    expect(rejected.status).toBe(400);
  });

  it('keeps academic years and classes isolated between schools', async () => {
    const secondActive = await call('POST', '/academic-years', {
      token: tokenA,
      body: {
        name: `Second ${suffix}`,
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        status: 'ACTIVE',
      },
    });
    expect(secondActive.status).toBe(409);
    expect(errorCode(secondActive.body)).toBe('ACTIVE_YEAR_CONFLICT');

    const otherYears = await call('GET', '/academic-years', { token: tokenB });
    expect(otherYears.status).toBe(200);
    expect(otherYears.body.data).toEqual([]);

    const otherClasses = await call('GET', '/classes', { token: tokenB });
    expect(otherClasses.status).toBe(200);
    expect(otherClasses.body.data).toEqual([]);

    const hiddenClass = await call('GET', `/classes/${classA}`, { token: tokenB });
    expect(hiddenClass.status).toBe(404);
    expect(errorCode(hiddenClass.body)).toBe('RESOURCE_NOT_FOUND');

    const crossTenantWrite = await call('PATCH', `/classes/${classA}`, {
      token: tokenB,
      body: { name: 'Hijacked' },
    });
    expect(crossTenantWrite.status).toBe(404);
  });

  it('accepts admin-defined grading bands and rejects gaps', async () => {
    const custom = [
      {
        grade: 'DIST',
        minPercentage: 75,
        maxPercentage: 100,
        gradePoint: 4,
        isPass: true,
        sortOrder: 1,
      },
      {
        grade: 'PASS',
        minPercentage: 40,
        maxPercentage: 75,
        gradePoint: 2,
        isPass: true,
        sortOrder: 2,
      },
      {
        grade: 'FAIL',
        minPercentage: 0,
        maxPercentage: 40,
        gradePoint: 0,
        isPass: false,
        sortOrder: 3,
      },
    ];

    const created = await call('POST', '/grading-schemes', {
      token: tokenA,
      body: { name: 'School custom scale', isDefault: true, bands: custom },
    });
    expect(created.status).toBe(201);
    const scheme = created.body.data as { id: string; isDefault: boolean; bands: unknown[] };
    expect(scheme.isDefault).toBe(true);
    expect(scheme.bands).toHaveLength(3);

    const second = await call('POST', '/grading-schemes', {
      token: tokenA,
      body: {
        name: 'Alternative scale',
        isDefault: true,
        bands: [
          {
            grade: 'A',
            minPercentage: 50,
            maxPercentage: 100,
            gradePoint: 3,
            isPass: true,
            sortOrder: 1,
          },
          {
            grade: 'F',
            minPercentage: 0,
            maxPercentage: 50,
            gradePoint: 0,
            isPass: false,
            sortOrder: 2,
          },
        ],
      },
    });
    expect(second.status).toBe(201);

    const list = await call('GET', '/grading-schemes', { token: tokenA });
    const schemes = list.body.data as Array<{ id: string; isDefault: boolean }>;
    expect(schemes.filter((row) => row.isDefault)).toHaveLength(1);
    expect(schemes.find((row) => row.id === scheme.id)?.isDefault).toBe(false);

    const gap = await call('POST', '/grading-schemes', {
      token: tokenA,
      body: {
        name: 'Broken scale',
        bands: [
          {
            grade: 'A',
            minPercentage: 0,
            maxPercentage: 50,
            gradePoint: 4,
            isPass: true,
            sortOrder: 1,
          },
          {
            grade: 'B',
            minPercentage: 60,
            maxPercentage: 100,
            gradePoint: 3,
            isPass: true,
            sortOrder: 2,
          },
        ],
      },
    });
    expect(gap.status).toBe(400);
    expect(errorCode(gap.body)).toBe('VALIDATION_ERROR');

    const hidden = await call('GET', `/grading-schemes/${scheme.id}`, { token: tokenB });
    expect(hidden.status).toBe(404);
  });

  it('creates and revokes subject grants', async () => {
    const grant = await call('POST', '/teacher-subject-assignments', {
      token: tokenA,
      body: { academicYearId: yearA, teacherId: teacherA, classId: classA, subjectId: subjectA },
    });
    expect(grant.status).toBe(201);
    const grantId = (grant.body.data as { id: string }).id;

    const duplicate = await call('POST', '/teacher-subject-assignments', {
      token: tokenA,
      body: { academicYearId: yearA, teacherId: teacherA, classId: classA, subjectId: subjectA },
    });
    expect(duplicate.status).toBe(409);
    expect(errorCode(duplicate.body)).toBe('ASSIGNMENT_CONFLICT');

    const crossTenantGrant = await call('POST', '/teacher-subject-assignments', {
      token: tokenB,
      body: { academicYearId: yearA, teacherId: teacherA, classId: classA, subjectId: subjectA },
    });
    expect(crossTenantGrant.status).toBe(404);

    const revoked = await call('DELETE', `/teacher-subject-assignments/${grantId}`, {
      token: tokenA,
      body: { reason: 'Timetable correction' },
    });
    expect(revoked.status).toBe(200);
    expect((revoked.body.data as { isActive: boolean }).isActive).toBe(false);
  });

  it('places a student once per class and hides records across tenants', async () => {
    const placement = {
      academicYearId: yearA,
      classId: classA,
      rollNumber: '1',
    };
    const created = await call('POST', '/students', {
      token: tokenA,
      body: {
        fullName: 'Student One',
        dateOfBirth: '2015-04-12',
        gender: 'FEMALE',
        guardianName: 'Parent One',
        placement,
      },
    });
    expect(created.status).toBe(201);
    const student = created.body.data as { id: string };

    const duplicateRoll = await call('POST', '/students', {
      token: tokenA,
      body: {
        fullName: 'Student Two',
        dateOfBirth: '2015-05-10',
        gender: 'FEMALE',
        guardianName: 'Parent Two',
        placement,
      },
    });
    expect(duplicateRoll.status).toBe(409);
    expect(errorCode(duplicateRoll.body)).toBe('DUPLICATE_RESOURCE');

    const hidden = await call('GET', `/students/${student.id}`, { token: tokenB });
    expect(hidden.status).toBe(404);

    const otherRoster = await call('GET', '/students', { token: tokenB });
    expect(otherRoster.status).toBe(200);
    expect(otherRoster.body.data).toEqual([]);

    const roster = await call(
      'GET',
      `/students?academicYearId=${yearA}&classId=${classA}`,
      { token: tokenA },
    );
    expect(roster.status).toBe(200);
    expect((roster.body.meta as { total: number }).total).toBe(1);
  });
});
