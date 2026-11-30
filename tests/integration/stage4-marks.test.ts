import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { closeDatabase, db, sqlClient } from '../../src/db/db.js';
import { users } from '../../src/db/schema/index.js';
import { issueRegistrationTicket } from '../../src/modules/auth/auth.tokens.js';

const TENANT_TABLES = [
  'academic_years',
  'assessment_components',
  'auth_tokens',
  'class_subjects',
  'classes',
  'exam_class_configurations',
  'exam_hall_rooms',
  'exam_subject_configurations',
  'exam_teacher_assignments',
  'examinations',
  'grading_scheme_bands',
  'grading_schemes',
  'marks_sheets',
  'school_settings',
  'student_mark_component_drafts',
  'student_mark_components',
  'student_mark_drafts',
  'student_marks',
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

describe('Stage 4 exams and marks API', () => {
  let app: FastifyInstance;
  let schoolA: Registered;
  let schoolB: Registered;
  let tokenA: string;
  let tokenB: string;
  let teacherToken: string;
  let unauthorizedTeacherToken: string;
  let yearA: string;
  let classA: string;
  let subjectA: string;
  let teacherA: string;
  let teacherB: string;
  let gradingSchemeA: string;
  let examA: string;
  let classConfigA: string;
  let subjectConfigA: string;
  let marksheetA: string;
  let studentMark1: string;
  let studentMark2: string;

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
    const email = `stage4-${label}-${suffix}@example.test`;
    const registrationToken = await issueRegistrationTicket({ email, method: 'EMAIL_OTP' });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register-school',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        registrationToken,
        schoolName: `Stage4 ${label} ${suffix}`,
        slug: `stage4-${label}-${suffix}`,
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
    if (response.statusCode !== 201) console.log('register error', response.body);
    expect(response.statusCode).toBe(201);
    return (response.json() as { data: Registered }).data;
  }

  async function login(email: string, role: 'SCHOOL_ADMIN' | 'TEACHER') {
    const deviceId = `stage4-${suffix}`;
    const started = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/email/start',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email, role }),
    });
    expect(started.statusCode).toBe(200);
    const challenge = started.json<{
      data: { challengeToken: string; devCode?: string };
    }>().data;
    expect(challenge.devCode).toBeDefined();

    const verified = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/email/verify',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json', 'x-device-id': deviceId },
      payload: JSON.stringify({
        challengeToken: challenge.challengeToken,
        code: challenge.devCode,
        role,
        deviceId,
      }),
    });
    expect(verified.statusCode).toBe(200);
    return verified.json<{ data: { accessToken: string } }>().data.accessToken;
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

    await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, schoolA.user.id));

    const yearResponse = await call('POST', '/academic-years', {
      token: tokenA,
      body: {
        name: `Stage4 Year ${suffix}`,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'ACTIVE',
      },
    });
    expect(yearResponse.status).toBe(201);
    yearA = (yearResponse.body.data as { id: string }).id;

    const classResponse = await call('POST', '/classes', {
      token: tokenA,
      body: { name: `Stage4 Class ${suffix}`, level: 6 },
    });
    expect(classResponse.status).toBe(201);
    classA = (classResponse.body.data as { id: string }).id;

    const subjectResponse = await call('POST', '/subjects', {
      token: tokenA,
      body: { name: `Stage4 Mathematics ${suffix}`, code: `M${suffix.slice(-5)}` },
    });
    expect(subjectResponse.status).toBe(201);
    subjectA = (subjectResponse.body.data as { id: string }).id;

    const curriculum = await call('POST', `/classes/${classA}/subjects`, {
      token: tokenA,
      body: { academicYearId: yearA, subjectId: subjectA },
    });
    expect(curriculum.status).toBe(201);

    const grading = await call('POST', '/grading-schemes', {
      token: tokenA,
      body: {
        name: `Stage4 scale ${suffix}`,
        isDefault: true,
        bands: [
          {
            grade: 'A',
            minPercentage: 70,
            maxPercentage: 100,
            gradePoint: 4,
            isPass: true,
            sortOrder: 1,
          },
          {
            grade: 'B',
            minPercentage: 40,
            maxPercentage: 70,
            gradePoint: 3,
            isPass: true,
            sortOrder: 2,
          },
          {
            grade: 'F',
            minPercentage: 0,
            maxPercentage: 40,
            gradePoint: 0,
            isPass: false,
            sortOrder: 3,
          },
        ],
      },
    });
    expect(grading.status).toBe(201);
    gradingSchemeA = (grading.body.data as { id: string }).id;

    const teacherCreate = await call('POST', '/teachers', {
      token: tokenA,
      body: {
        fullName: 'Stage Four Teacher',
        email: `stage4-teacher-${suffix}@example.test`,
      },
    });
    expect(teacherCreate.status).toBe(201);
    teacherA = (teacherCreate.body.data as { id: string }).id;

    const secondTeacherCreate = await call('POST', '/teachers', {
      token: tokenA,
      body: {
        fullName: 'Unauthorized Teacher',
        email: `stage4-unauth-${suffix}@example.test`,
      },
    });
    expect(secondTeacherCreate.status).toBe(201);
    teacherB = (secondTeacherCreate.body.data as { id: string }).id;

    teacherToken = await login(`stage4-teacher-${suffix}@example.test`, 'TEACHER');
    unauthorizedTeacherToken = await login(`stage4-unauth-${suffix}@example.test`, 'TEACHER');

    for (const teacherId of [teacherA, teacherB]) {
      const grant = await call('POST', '/teacher-subject-assignments', {
        token: tokenA,
        body: { academicYearId: yearA, teacherId, classId: classA, subjectId: subjectA },
      });
      expect(grant.status).toBe(201);
    }

    for (const [index, fullName] of ['Student One', 'Student Two'].entries()) {
      const created = await call('POST', '/students', {
        token: tokenA,
        body: {
          fullName: `${fullName} ${suffix}`,
          dateOfBirth: '2014-04-12',
          gender: index === 0 ? 'FEMALE' : 'MALE',
          guardianName: `Guardian ${index + 1}`,
          placement: {
            academicYearId: yearA,
            classId: classA,
            rollNumber: String(index + 1),
          },
        },
      });
      expect(created.status).toBe(201);
    }
  });

  afterAll(async () => {
    await app.close();
    await removeTestTenants(
      [schoolA?.school.id, schoolB?.school.id].filter(Boolean) as string[],
    );
    await closeDatabase();
  });

  it('configures, activates, and protects an examination', async () => {
    const created = await call('POST', '/examinations', {
      token: tokenA,
      body: {
        name: `Mid Term ${suffix}`,
        academicYearId: yearA,
        sequenceNumber: 1,
        description: 'Stage 4 integration exam',
        evaluations: [{ type: 'WRITTEN' }, { type: 'ORAL' }],
        classIds: [classA],
      },
    });
    expect(created.status).toBe(201);
    const detail = created.body.data as {
      id: string;
      classes: Array<{ id: string; subjects: unknown[] }>;
      status: string;
    };
    examA = detail.id;
    classConfigA = detail.classes[0]!.id;
    expect(detail.status).toBe('UNLOCKED');
    expect(detail.classes[0]!.subjects).toHaveLength(0);

    const configured = await call(
      'POST',
      `/examinations/${examA}/classes/${classConfigA}/subjects`,
      {
        token: tokenA,
        body: {
          subjectId: subjectA,
          gradingSchemeId: gradingSchemeA,
          assignedTeacherId: teacherA,
          status: 'ACTIVE',
          evaluations: [
            {
              type: 'WRITTEN',
              fullMarks: 60,
              examDate: '2026-11-18',
              startTime: '00:00',
              endTime: '23:59',
            },
            {
              type: 'ORAL',
              fullMarks: 40,
              examDate: '2026-11-18',
              startTime: '00:00',
              endTime: '23:59',
            },
          ],
        },
      },
    );
    expect(configured.status).toBe(201);
    const configuredDetail = configured.body.data as {
      classes: Array<{
        subjects: Array<{
          id: string;
          marksheet: { id: string } | null;
          components: unknown[];
          evaluations: unknown[];
        }>;
      }>;
    };
    subjectConfigA = configuredDetail.classes[0]!.subjects[0]!.id;
    marksheetA = configuredDetail.classes[0]!.subjects[0]!.marksheet!.id;
    expect(configuredDetail.classes[0]!.subjects[0]!.components).toHaveLength(2);
    expect(configuredDetail.classes[0]!.subjects[0]!.evaluations).toHaveLength(2);

    // Subject full marks are derived from evaluations; only evaluation marks
    // can be updated. An invalid evaluation mark is rejected by validation.
    const invalidEvaluation = await call(
      'PATCH',
      `/exam-subject-configurations/${subjectConfigA}`,
      {
        token: tokenA,
        body: {
          evaluations: [
            { type: 'WRITTEN', fullMarks: -1 },
            { type: 'ORAL', fullMarks: 40 },
          ],
        },
      },
    );
    expect(invalidEvaluation.status).toBe(400);
    expect(errorCode(invalidEvaluation.body)).toBe('VALIDATION_ERROR');

    const examDetail = await call('GET', `/examinations/${examA}`, { token: tokenA });
    expect(examDetail.status).toBe(200);
    expect(examDetail.body.data).toMatchObject({ status: 'UNLOCKED' });

    const otherExams = await call('GET', '/examinations', { token: tokenB });
    expect(otherExams.status).toBe(200);
    expect(otherExams.body.data).toEqual([]);

    const hiddenExam = await call('GET', `/examinations/${examA}`, { token: tokenB });
    expect(hiddenExam.status).toBe(404);

    const teacherList = await call('GET', '/examinations', { token: teacherToken });
    expect(teacherList.status).toBe(200);
    expect((teacherList.body.data as Array<{ id: string }>).some((row) => row.id === examA)).toBe(
      true,
    );
  });

  it('shows an incomplete preview before marks entry', async () => {
    const preview = await call(
      'GET',
      `/examinations/${examA}/results/preview?classId=${classA}`,
      { token: tokenA },
    );
    expect(preview.status).toBe(200);
    const data = preview.body.data as {
      summary: { students: number; complete: number; incomplete: number };
    };
    expect(data.summary.students).toBe(2);
    expect(data.summary.incomplete).toBe(2);
    expect(data.summary.complete).toBe(0);
  });

  it('restricts marksheet access to authorized teachers', async () => {
    const unauthorized = await call('GET', `/marks/${marksheetA}`, {
      token: unauthorizedTeacherToken,
    });
    expect(unauthorized.status).toBe(403);
    expect(errorCode(unauthorized.body)).toBe('AUTH_FORBIDDEN');

    const crossTenant = await call('GET', `/marks/${marksheetA}`, { token: tokenB });
    expect(crossTenant.status).toBe(404);
    expect(errorCode(crossTenant.body)).toBe('RESOURCE_NOT_FOUND');

    const list = await call('GET', '/marks', { token: teacherToken });
    expect(list.status).toBe(200);
    const rows = list.body.data as Array<{ id: string; totalStudents: number }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(marksheetA);
    expect(rows[0]!.totalStudents).toBe(2);
  });

  it('serves printable sheets only from published snapshots', async () => {
    const examPrint = await call(
      'GET',
      `/marksheets/print/exam?examinationId=${examA}&academicYearId=${yearA}&classId=${classA}`,
      { token: tokenA },
    );
    expect(examPrint.status).toBe(200);
    expect((examPrint.body.data as { rows: unknown[] }).rows).toEqual([]);

    const overallPrint = await call(
      'GET',
      `/marksheets/print/overall?academicYearId=${yearA}&classId=${classA}`,
      { token: tokenA },
    );
    expect(overallPrint.status).toBe(200);
    expect((overallPrint.body.data as { examId: string; rows: unknown[] }).examId).toBe('OVERALL');
    expect((overallPrint.body.data as { rows: unknown[] }).rows).toEqual([]);

    const teacherPrint = await call(
      'GET',
      `/marksheets/print/exam?examinationId=${examA}&academicYearId=${yearA}&classId=${classA}`,
      { token: teacherToken },
    );
    expect(teacherPrint.status).toBe(403);
  });

  it('validates entries, enforces optimistic concurrency, and stores absent marks', async () => {
    const detail = await call('GET', `/marks/${marksheetA}`, { token: teacherToken });
    expect(detail.status).toBe(200);
    const data = detail.body.data as {
      version: number;
      rows: Array<{ studentMarkId: string; status: string }>;
      components: Array<{ id: string; name: string }>;
      editable: boolean;
    };
    expect(data.editable).toBe(true);
    expect(data.rows).toHaveLength(2);
    expect(data.rows.every((row) => row.status === 'NOT_ENTERED')).toBe(true);
    studentMark1 = data.rows[0]!.studentMarkId;
    studentMark2 = data.rows[1]!.studentMarkId;
    const written = data.components.find((component) => component.name === 'Written');
    const oral = data.components.find((component) => component.name === 'Oral');
    expect(written).toBeTruthy();
    expect(oral).toBeTruthy();

    // An admin-set deadline closes entry for teachers without touching marks.
    const closed = await call('PATCH', `/marks/${marksheetA}/entry-window`, {
      token: tokenA,
      body: { marksEntryEndAt: new Date(Date.now() - 60_000).toISOString() },
    });
    expect(closed.status).toBe(200);
    const afterDeadline = await call('GET', `/marks/${marksheetA}`, { token: teacherToken });
    expect(afterDeadline.status).toBe(200);
    expect((afterDeadline.body.data as { editable: boolean }).editable).toBe(false);
    const cleared = await call('PATCH', `/marks/${marksheetA}/entry-window`, {
      token: tokenA,
      body: { marksEntryEndAt: null },
    });
    expect(cleared.status).toBe(200);

    const overMax = await call('PATCH', `/marks/${marksheetA}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: data.version,
        entries: [
          {
            studentMarkId: studentMark1,
            status: 'PRESENT',
            components: [
              { componentId: written!.id, obtainedMarks: 61 },
              { componentId: oral!.id, obtainedMarks: 30 },
            ],
          },
        ],
      },
    });
    expect(overMax.status).toBe(400);
    expect(errorCode(overMax.body)).toBe('VALIDATION_ERROR');

    const saved = await call('PATCH', `/marks/${marksheetA}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: data.version,
        entries: [
          {
            studentMarkId: studentMark1,
            status: 'PRESENT',
            components: [
              { componentId: written!.id, obtainedMarks: 55 },
              { componentId: oral!.id, obtainedMarks: 35 },
            ],
          },
          {
            studentMarkId: studentMark2,
            status: 'ABSENT',
            components: [
              { componentId: written!.id, obtainedMarks: null, status: 'ABSENT' },
              { componentId: oral!.id, obtainedMarks: null, status: 'ABSENT' },
            ],
            note: 'Medical leave',
          },
        ],
      },
    });
    expect(saved.status).toBe(200);
    const savedData = saved.body.data as {
      version: number;
      counts: { present: number; absent: number; notEntered: number };
      rows: Array<{ studentMarkId: string; status: string; totalObtained: number | null }>;
    };
    expect(savedData.version).toBe(data.version + 1);
    expect(savedData.counts).toMatchObject({ present: 1, absent: 1, notEntered: 0 });
    expect(
      savedData.rows.find((row) => row.studentMarkId === studentMark1)?.totalObtained,
    ).toBe(90);

    const stale = await call('PATCH', `/marks/${marksheetA}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: data.version,
        entries: [
          {
            studentMarkId: studentMark1,
            status: 'PRESENT',
            components: [
              { componentId: written!.id, obtainedMarks: 50 },
              { componentId: oral!.id, obtainedMarks: 30 },
            ],
          },
        ],
      },
    });
    expect(stale.status).toBe(409);
    expect(errorCode(stale.body)).toBe('VERSION_CONFLICT');
  });

  it('submits, verifies, locks, reopens, and corrects a marksheet', async () => {
    const beforeSubmit = (await call('GET', `/marks/${marksheetA}`, { token: teacherToken })).body.data as {
      components: Array<{ id: string; name: string }>;
    };
    const writtenForSubmit = beforeSubmit.components.find((component) => component.name === 'Written');
    expect(writtenForSubmit).toBeTruthy();
    const submitted = await call('POST', `/marks/${marksheetA}/submit`, {
      token: teacherToken,
      body: { expectedVersion: 2, componentId: writtenForSubmit!.id },
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data).toMatchObject({ status: 'SUBMITTED', version: 3 });

    const verified = await call('POST', `/marks/${marksheetA}/verify`, {
      token: tokenA,
      body: { expectedVersion: 3 },
    });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ status: 'VERIFIED', version: 4 });

    // Evaluations are submitted and approved one at a time. Reopen after the
    // Written approval, then submit and approve the Oral evaluation.
    const reopened = await call('POST', `/marks/${marksheetA}/reopen`, {
      token: tokenA,
      body: { expectedVersion: 4, reason: 'Approve the remaining evaluation' },
    });
    expect(reopened.status).toBe(200);
    const oralForSubmit = beforeSubmit.components.find((component) => component.name === 'Oral');
    expect(oralForSubmit).toBeTruthy();
    const oralSubmit = await call('POST', `/marks/${marksheetA}/submit`, {
      token: teacherToken,
      body: { expectedVersion: 5, componentId: oralForSubmit!.id },
    });
    expect(oralSubmit.status).toBe(200);
    const oralVerified = await call('POST', `/marks/${marksheetA}/verify`, {
      token: tokenA,
      body: { expectedVersion: 6 },
    });
    expect(oralVerified.status).toBe(200);

    // Verification promotes draft rows into accepted rows with new ids, so
    // corrections must target the refreshed accepted row.
    const refreshed = (await call('GET', `/marks/${marksheetA}`, { token: tokenA })).body.data;
    studentMark2 = refreshed.acceptedRows[1].studentMarkId;

    // Locking now generates result snapshots, so every student must have a
    // calculable result before the exam can be locked.
    const beforeLock = await call('GET', `/marks/${marksheetA}`, { token: tokenA });
    const beforeLockData = beforeLock.body.data as {
      version: number;
      components: Array<{ id: string; name: string }>;
    };
    const writtenBeforeLock = beforeLockData.components.find((item) => item.name === 'Written');
    const oralBeforeLock = beforeLockData.components.find((item) => item.name === 'Oral');
    const preLockCorrection = await call('POST', `/marks/${marksheetA}/correct`, {
      token: tokenA,
      body: {
        expectedVersion: beforeLockData.version,
        reason: 'Medical certificate received before the exam was locked',
        entries: [
          {
            studentMarkId: studentMark2,
            status: 'PRESENT',
            components: [
              { componentId: writtenBeforeLock!.id, obtainedMarks: 20 },
              { componentId: oralBeforeLock!.id, obtainedMarks: 10 },
            ],
          },
        ],
      },
    });
    expect(preLockCorrection.status).toBe(200);

    const preview = await call(
      'GET',
      `/examinations/${examA}/results/preview?classId=${classA}`,
      { token: tokenA },
    );
    expect(preview.status).toBe(200);
    expect((preview.body.data as { summary: { complete: number; incomplete: number } }).summary).toMatchObject(
      { complete: 2, incomplete: 0 },
    );

    const detail = await call('GET', `/marks/${marksheetA}`, { token: tokenA });
    const detailData = detail.body.data as {
      version: number;
      correctionAllowed: boolean;
      components: Array<{ id: string; name: string }>;
    };
    expect(detailData.correctionAllowed).toBe(true);

    const written = detailData.components.find((component) => component.name === 'Written');
    const oral = detailData.components.find((component) => component.name === 'Oral');
    expect(written).toBeTruthy();
    expect(oral).toBeTruthy();
    const corrected = await call('POST', `/marks/${marksheetA}/correct`, {
      token: tokenA,
      body: {
        expectedVersion: detailData.version,
        reason: 'Absent student later produced a medical certificate',
        entries: [
          {
            studentMarkId: studentMark2,
            status: 'PRESENT',
            components: [
              { componentId: written!.id, obtainedMarks: 25 },
              { componentId: oral!.id, obtainedMarks: 15 },
            ],
          },
        ],
      },
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.data).toMatchObject({ requiresRepublish: true, changes: 1 });

    const correctedDetail = await call('GET', `/marks/${marksheetA}`, { token: tokenA });
    expect((correctedDetail.body.data as { status: string }).status).toBe('VERIFIED');
  });
});
