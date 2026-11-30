import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { closeDatabase, db, sqlClient } from '../../src/db/db.js';
import { users } from '../../src/db/schema/index.js';
import { issueRegistrationTicket } from '../../src/modules/auth/auth.tokens.js';

const TENANT_TABLES = [
  'academic_years', 'assessment_components', 'auth_tokens', 'class_subjects',
  'classes', 'exam_class_configurations', 'exam_subject_configurations', 'exam_teacher_assignments',
  'examinations', 'grading_scheme_bands', 'grading_schemes', 'marks_update_requests', 'marks_sheets', 'school_settings',
  'student_mark_component_drafts', 'student_mark_components', 'student_mark_drafts',
  'student_marks', 'student_subject_registrations', 'students',
  'subjects', 'teacher_subject_assignments', 'user_sessions', 'users',
] as const;

const suffix = `ur${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
const ip = () => `10.${Math.floor(Math.random() * 253) + 1}.0.1`;

describe('Marks update requests', () => {
  let app: FastifyInstance;
  let token = '';
  let teacherToken = '';
  let schoolId = '';
  let marksheetId = '';
  let version = 0;
  let studentMarkId = '';
  let writtenId = '';
  let oralId = '';

  async function call(method: HTTPMethods, url: string, options: { token?: string; body?: unknown } = {}) {
    const response = await app.inject({
      method,
      url: `/api/v1${url}`,
      remoteAddress: ip(),
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(options.body ? { payload: JSON.stringify(options.body) } : {}),
    });
    let body: any = {};
    try { body = response.json(); } catch { /* ignore */ }
    return { status: response.statusCode, body };
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const email = `${suffix}@example.test`;
    const registrationToken = await issueRegistrationTicket({ email, method: 'EMAIL_OTP' });
    const registered = await call('POST', '/auth/register-school', {
      body: {
        registrationToken,
        schoolName: `Update Req ${suffix}`,
        slug: suffix,
        adminFullName: 'Admin Update',
        email,
        addressLine1: '1 Test Rd', city: 'Test', district: 'Test', block: 'Test', state: 'Test',
        postalCode: '700001', timezone: 'Asia/Kolkata', acceptTerms: true,
      },
    });
    expect(registered.status).toBe(201);
    token = registered.body.data.accessToken;
    schoolId = registered.body.data.school.id;
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, registered.body.data.user.id));

    const year = (await call('POST', '/academic-years', { token, body: {
      name: `Year ${suffix}`, startDate: '2026-01-01', endDate: '2026-12-31', status: 'ACTIVE',
    } })).body.data.id;
    const classId = (await call('POST', '/classes', { token, body: { name: `Class ${suffix}`, level: 6 } })).body.data.id;
    const subjectId = (await call('POST', '/subjects', { token, body: { name: `Math ${suffix}`, code: suffix.slice(-5).toUpperCase() } })).body.data.id;
    await call('POST', `/classes/${classId}/subjects`, { token, body: { academicYearId: year, subjectId } });
    const grading = (await call('POST', '/grading-schemes', { token, body: {
      name: `Scale ${suffix}`, isDefault: true, bands: [
        { grade: 'A', minPercentage: 70, maxPercentage: 100, gradePoint: 4, isPass: true, sortOrder: 1 },
        { grade: 'F', minPercentage: 0, maxPercentage: 70, gradePoint: 0, isPass: false, sortOrder: 2 },
      ],
    } })).body.data.id;

    const teacherEmail = `teacher-${suffix}@example.test`;
    const teacher = (await call('POST', '/teachers', { token, body: { fullName: 'Teacher Update', email: teacherEmail } })).body.data.id;
    await call('POST', '/teacher-subject-assignments', { token, body: { academicYearId: year, teacherId: teacher, classId, subjectId } });
    const started = await call('POST', '/auth/login/email/start', { body: { email: teacherEmail, role: 'TEACHER' } });
    const loginVerified = await call('POST', '/auth/login/email/verify', { body: {
      challengeToken: started.body.data.challengeToken, code: started.body.data.devCode, deviceId: `dev-${suffix}`,
    } });
    teacherToken = loginVerified.body.data.accessToken;

    await call('POST', '/students', { token, body: {
      fullName: `Student ${suffix}`, dateOfBirth: '2014-04-12', gender: 'MALE', guardianName: 'Guardian',
      placement: { academicYearId: year, classId, rollNumber: '1' },
    } });

    const exam = (await call('POST', '/examinations', { token, body: {
      name: `Exam ${suffix}`, academicYearId: year, sequenceNumber: 1, classIds: [classId],
      evaluations: [{ type: 'WRITTEN' }, { type: 'ORAL' }],
    } })).body.data;
    const configured = (await call('POST', `/examinations/${exam.id}/classes/${exam.classes[0].id}/subjects`, {
      token,
      body: {
        subjectId, gradingSchemeId: grading, assignedTeacherId: teacher, status: 'ACTIVE',
        evaluations: [
          { type: 'WRITTEN', fullMarks: 20, examDate: '2026-11-20', startTime: '00:00', endTime: '23:59' },
          { type: 'ORAL', fullMarks: 10, examDate: '2026-11-20', startTime: '00:00', endTime: '23:59' },
        ],
      },
    })).body.data;
    marksheetId = configured.classes[0].subjects[0].marksheet.id;

    const detail = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    version = detail.version;
    studentMarkId = detail.rows[0].studentMarkId;
    writtenId = detail.components.find((c: any) => c.name === 'Written').id;
    oralId = detail.components.find((c: any) => c.name === 'Oral').id;
    const saved = await call('PATCH', `/marks/${marksheetId}/entries`, { token: teacherToken, body: {
      expectedVersion: version,
      entries: [{ studentMarkId, status: 'PRESENT', components: [
        { componentId: writtenId, obtainedMarks: 10 }, { componentId: oralId, obtainedMarks: 5 },
      ] }],
    } });
    expect(saved.status).toBe(200);
    version = saved.body.data.version;
    const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: teacherToken,
      body: { expectedVersion: version, componentId: writtenId },
    });
    expect(submitted.status).toBe(200);
    version = submitted.body.data.version;
    const verified = await call('POST', `/marks/${marksheetId}/verify`, { token, body: { expectedVersion: version } });
    expect(verified.status).toBe(200);
    version = verified.body.data.version;
    // Verification promotes draft rows into the accepted table with new ids.
    // Refresh the id so update requests target the accepted mark row.
    const verifiedDetail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    studentMarkId = verifiedDetail.acceptedRows[0].studentMarkId;
  });

  afterAll(async () => {
    await app?.close();
    try {
      await sqlClient.begin(async (sql) => {
        await sql`set local session_replication_role = replica`;
        for (const table of TENANT_TABLES) {
          await sql.unsafe(`delete from "${table}" where school_id = any($1)`, [[schoolId].filter(Boolean)]);
        }
        await sql.unsafe('delete from schools where id = any($1)', [[schoolId].filter(Boolean)]);
      });
    } catch (error) { console.error('cleanup failed', error); }
    await closeDatabase();
  });

  it('submits a teacher request and applies proposed marks when the admin accepts it', async () => {
    const created = await call('POST', `/marks/${marksheetId}/update-requests`, {
      token: teacherToken,
      body: {
        expectedVersion: version,
        reason: 'Correct written marks after rechecking the answer sheet',
        entries: [{ studentMarkId, status: 'PRESENT', components: [
          { componentId: writtenId, obtainedMarks: 15 },
        ] }],
      },
    });
    expect(created.status).toBe(200);
    const requestId = created.body.data.id;

    const teacherAccept = await call('POST', `/marks/${marksheetId}/update-requests/${requestId}/accept`, {
      token: teacherToken, body: { expectedVersion: version },
    });
    expect(teacherAccept.status).toBe(403);

    const listed = await call('GET', `/marks/${marksheetId}/update-requests`, { token });
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0]).toMatchObject({ status: 'SUBMITTED', submittedBy: expect.any(String) });
    expect(listed.body.data[0].proposedEntries[0]).toMatchObject({
      studentMarkId,
      status: 'PRESENT',
      before: {
        status: 'PRESENT',
        components: expect.arrayContaining([
          { componentId: writtenId, obtainedMarks: 10, status: 'PRESENT' },
        ]),
      },
    });

    const accepted = await call('POST', `/marks/${marksheetId}/update-requests/${requestId}/accept`, {
      token, body: { expectedVersion: version, note: 'Verified and applied' },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'ACCEPTED', changes: 1, requiresRepublish: true });
    expect(accepted.body.data.submittedBy).not.toBe(accepted.body.data.processedBy);

    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    const afterWritten = after.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks;
    expect(afterWritten).toBe(15);
    expect(after.acceptedRows[0].components.find((c: any) => c.componentId === oralId)?.obtainedMarks ?? null).toBeNull();
    expect(after.version).toBe(version + 1);
  });

  it('allows a School Admin to submit and immediately accept their own request', async () => {
    const detail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    const current = detail.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks;
    const created = await call('POST', `/marks/${marksheetId}/update-requests`, {
      token,
      body: {
        expectedVersion: detail.version,
        reason: 'Admin self-correction after final review',
        entries: [{ studentMarkId, status: 'PRESENT', components: [
          { componentId: writtenId, obtainedMarks: current + 1 },
        ] }],
      },
    });
    expect(created.status).toBe(200);
    const accepted = await call('POST', `/marks/${marksheetId}/update-requests/${created.body.data.id}/accept`, {
      token, body: { expectedVersion: detail.version },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.submittedBy).toBe(accepted.body.data.processedBy);
    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    expect(after.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks).toBe(current + 1);
  });

  it('rejects a request without changing marks', async () => {
    const detail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    const before = detail.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks;
    const created = await call('POST', `/marks/${marksheetId}/update-requests`, {
      token: teacherToken,
      body: {
        expectedVersion: detail.version,
        reason: 'Request that will be rejected',
        entries: [{ studentMarkId, status: 'PRESENT', components: [
          { componentId: writtenId, obtainedMarks: before + 2 },
        ] }],
      },
    });
    expect(created.status).toBe(200);
    const teacherReject = await call('POST', `/marks/${marksheetId}/update-requests/${created.body.data.id}/reject`, {
      token: teacherToken, body: { expectedVersion: detail.version, reason: 'Not allowed' },
    });
    expect(teacherReject.status).toBe(403);
    const rejected = await call('POST', `/marks/${marksheetId}/update-requests/${created.body.data.id}/reject`, {
      token, body: { expectedVersion: detail.version, reason: 'Not supported by evidence' },
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe('REJECTED');
    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    expect(after.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks).toBe(before);
    expect(after.version).toBe(detail.version);
  });

  it('rejects an update request that spans more than one evaluation', async () => {
    const detail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    const created = await call('POST', `/marks/${marksheetId}/update-requests`, {
      token: teacherToken,
      body: {
        expectedVersion: detail.version,
        reason: 'Combined evaluation correction',
        entries: [{ studentMarkId, status: 'PRESENT', components: [
          { componentId: writtenId, obtainedMarks: 16 },
          { componentId: oralId, obtainedMarks: 6 },
        ] }],
      },
    });
    expect(created.status).toBe(400);
  });

  it('applies an Oral-only request without demanding Written marks', async () => {
    const detail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    const writtenBefore = detail.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks;
    const created = await call('POST', `/marks/${marksheetId}/update-requests`, {
      token: teacherToken,
      body: {
        expectedVersion: detail.version,
        reason: 'Recheck oral assessment only',
        entries: [{ studentMarkId, status: 'PRESENT', components: [
          { componentId: oralId, obtainedMarks: 7 },
        ] }],
      },
    });
    expect(created.status).toBe(200);
    const accepted = await call(
      'POST',
      `/marks/${marksheetId}/update-requests/${created.body.data.id}/accept`,
      { token, body: { expectedVersion: detail.version } },
    );
    expect(accepted.status).toBe(200);
    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    expect(after.acceptedRows[0].components.find((c: any) => c.componentId === oralId).obtainedMarks).toBe(7);
    expect(after.acceptedRows[0].components.find((c: any) => c.componentId === writtenId).obtainedMarks).toBe(writtenBefore);
  });
});
