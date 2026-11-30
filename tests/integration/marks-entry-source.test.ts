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

const suffix = `src${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
const ip = () => `10.${Math.floor(Math.random() * 253) + 1}.0.1`;

describe('Marks row source', () => {
  let app: FastifyInstance;
  let token = '';
  let schoolId = '';
  let marksheetId = '';
  let version = 0;
  let studentMarkId = '';
  let writtenId = '';
  let studentName = '';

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
        schoolName: `Source ${suffix}`,
        slug: suffix,
        adminFullName: 'Admin Source',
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

    studentName = `Student ${suffix}`;
    await call('POST', '/students', { token, body: {
      fullName: studentName, dateOfBirth: '2014-04-12', gender: 'MALE', guardianName: 'Guardian',
      placement: { academicYearId: year, classId, rollNumber: '1' },
    } });

    const exam = (await call('POST', '/examinations', { token, body: {
      name: `Exam ${suffix}`, academicYearId: year, sequenceNumber: 1, classIds: [classId],
      evaluations: [{ type: 'WRITTEN' }],
    } })).body.data;
    const configured = (await call('POST', `/examinations/${exam.id}/classes/${exam.classes[0].id}/subjects`, {
      token,
      body: {
        subjectId, gradingSchemeId: grading, status: 'ACTIVE',
        evaluations: [{ type: 'WRITTEN', fullMarks: 20, examDate: '2026-11-20', startTime: '00:00', endTime: '23:59' }],
      },
    })).body.data;
    marksheetId = configured.classes[0].subjects[0].marksheet.id;

    const detail = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    version = detail.version;
    studentMarkId = detail.rows[0].studentMarkId;
    writtenId = detail.components.find((c: any) => c.name === 'Written').id;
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

  it('records RAPID when entries are saved from rapid entry', async () => {
    const saved = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token,
      body: {
        expectedVersion: version,
        source: 'RAPID',
        entries: [{ studentMarkId, status: 'PRESENT', components: [{ componentId: writtenId, obtainedMarks: 10 }] }],
      },
    });
    expect(saved.status).toBe(200);
    version = saved.body.data.version;
    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    expect(after.rows[0].lastUpdatedSource).toBe('RAPID');
  });

  it('records EXCEL when marks are imported from a spreadsheet', async () => {
    const imported = await call('POST', `/marksheets/${marksheetId}/import`, {
      token,
      body: {
        originalFilename: 'marks.xlsx',
        rows: [{
          sourceRow: 2,
          rollNumber: '1',
          studentName,
          status: 'PRESENT',
          components: [{ componentId: writtenId, obtainedMarks: 12 }],
        }],
      },
    });
    expect(imported.status).toBe(200);
    const after = (await call('GET', `/marks/${marksheetId}`, { token })).body.data;
    expect(after.rows[0].lastUpdatedSource).toBe('EXCEL');
  });
});
