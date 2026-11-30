import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { closeDatabase, db, sqlClient } from '../../src/db/db.js';
import {
  studentMarkComponentDrafts,
  studentMarkDrafts,
  users,
} from '../../src/db/schema/index.js';
import { issueRegistrationTicket } from '../../src/modules/auth/auth.tokens.js';

const TENANT_TABLES = [
  'academic_years', 'assessment_components', 'auth_tokens', 'class_subjects',
  'classes', 'exam_class_configurations', 'exam_subject_configurations', 'exam_teacher_assignments',
  'examinations', 'grading_scheme_bands', 'grading_schemes', 'marks_update_requests', 'marks_sheets',
  'school_settings', 'student_mark_component_drafts', 'student_mark_components',
  'student_mark_drafts', 'student_marks', 'student_subject_registrations', 'students',
  'subjects', 'teacher_subject_assignments', 'user_sessions', 'users',
] as const;

const suffix = `pd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
const ip = () => `10.${Math.floor(Math.random() * 253) + 1}.0.1`;

describe('Per-user mark drafts', () => {
  let app: FastifyInstance;
  let adminToken = '';
  let teacherToken = '';
  let schoolId = '';
  let academicYearId = '';
  let adminId = '';
  let teacherId = '';
  let marksheetId = '';
  let examId = '';
  let classId = '';
  let componentId = '';
  let version = 0;
  let teacherRowId = '';
  let adminRowId = '';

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

  const draftMark = (detail: any) =>
    detail.rows[0].components.find((item: any) => item.componentId === componentId)?.obtainedMarks ?? null;
  const submittedMark = (detail: any) =>
    detail.submittedRows?.[0]?.components.find((item: any) => item.componentId === componentId)
      ?.obtainedMarks ?? null;
  const acceptedMark = (detail: any) =>
    detail.acceptedRows[0].components.find((item: any) => item.componentId === componentId)?.obtainedMarks ?? null;
  const statusOf = (detail: any, id: string) =>
    detail.evaluationStatuses.find((row: any) => row.componentId === id)?.status;
  const detailFor = async (token: string) =>
    (await call('GET', `/marks/${marksheetId}`, { token })).body.data;

  async function ensureApproved(id: string, mark: number, token = adminToken) {
    let detail = await detailFor(token);
    let currentVersion = detail.version;
    const status = statusOf(detail, id);
    if (status === 'COMPLETED') return detail;
    if (status === 'APPROVED') {
      const completed = await call('POST', `/marks/${marksheetId}/complete`, {
        token: adminToken,
        body: { expectedVersion: currentVersion, componentId: id },
      });
      expect(completed.status, JSON.stringify(completed.body)).toBe(200);
      return detailFor(token);
    }
    if (status !== 'SUBMITTED') {
      const saved = await call('PATCH', `/marks/${marksheetId}/entries`, {
        token,
        body: {
          expectedVersion: currentVersion,
          partial: true,
          entries: [{
            studentMarkId: detail.rows[0].studentMarkId,
            status: 'PRESENT',
            components: [{ componentId: id, obtainedMarks: mark }],
          }],
        },
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      currentVersion = saved.body.data.version;
    }
    if (status !== 'SUBMITTED') {
      const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
        token,
        body: { expectedVersion: currentVersion, componentId: id },
      });
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
      currentVersion = submitted.body.data.version;
    }
    const verified = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId: id },
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    detail = await detailFor(token);
    expect(statusOf(detail, id)).toBe('COMPLETED');
    return detail;
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const email = `${suffix}@example.test`;
    const registrationToken = await issueRegistrationTicket({ email, method: 'EMAIL_OTP' });
    const registered = await call('POST', '/auth/register-school', {
      body: {
        registrationToken,
        schoolName: `Drafts ${suffix}`,
        slug: suffix,
        adminFullName: 'Admin Drafts',
        email,
        addressLine1: '1 Test Rd', city: 'Test', district: 'Test', block: 'Test', state: 'Test',
        postalCode: '700001', timezone: 'Asia/Kolkata', acceptTerms: true,
      },
    });
    expect(registered.status).toBe(201);
    adminToken = registered.body.data.accessToken;
    adminId = registered.body.data.user.id;
    schoolId = registered.body.data.school.id;
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, adminId));

    const year = (await call('POST', '/academic-years', { token: adminToken, body: {
      name: `Year ${suffix}`, startDate: '2026-01-01', endDate: '2026-12-31', status: 'ACTIVE',
    } })).body.data.id;
    academicYearId = year;
    classId = (await call('POST', '/classes', { token: adminToken, body: { name: `Class ${suffix}`, level: 6 } })).body.data.id;
    const subjectId = (await call('POST', '/subjects', { token: adminToken, body: {
      name: `Math ${suffix}`, code: suffix.slice(-5).toUpperCase(),
    } })).body.data.id;
    await call('POST', `/classes/${classId}/subjects`, {
      token: adminToken, body: { academicYearId: year, subjectId },
    });
    const grading = (await call('POST', '/grading-schemes', { token: adminToken, body: {
      name: `Scale ${suffix}`, isDefault: true, bands: [
        { grade: 'A', minPercentage: 70, maxPercentage: 100, gradePoint: 4, isPass: true, sortOrder: 1 },
        { grade: 'F', minPercentage: 0, maxPercentage: 70, gradePoint: 0, isPass: false, sortOrder: 2 },
      ],
    } })).body.data.id;

    const teacherEmail = `teacher-${suffix}@example.test`;
    teacherId = (await call('POST', '/teachers', {
      token: adminToken, body: { fullName: 'Teacher Drafts', email: teacherEmail },
    })).body.data.id;
    await call('POST', '/teacher-subject-assignments', {
      token: adminToken, body: { academicYearId: year, teacherId, classId, subjectId },
    });
    const started = await call('POST', '/auth/login/email/start', {
      body: { email: teacherEmail, role: 'TEACHER' },
    });
    teacherToken = (await call('POST', '/auth/login/email/verify', { body: {
      challengeToken: started.body.data.challengeToken,
      code: started.body.data.devCode,
      deviceId: `dev-${suffix}`,
    } })).body.data.accessToken;

    await call('POST', '/students', { token: adminToken, body: {
      fullName: `Student ${suffix}`, dateOfBirth: '2014-04-12', gender: 'MALE', guardianName: 'Guardian',
      placement: { academicYearId: year, classId, rollNumber: '1' },
    } });

    const exam = (await call('POST', '/examinations', { token: adminToken, body: {
      name: `Exam ${suffix}`, academicYearId: year, sequenceNumber: 1, classIds: [classId],
      evaluations: [{ type: 'WRITTEN' }, { type: 'ORAL' }],
    } })).body.data;
    examId = exam.id;
    const configured = (await call('POST', `/examinations/${exam.id}/classes/${exam.classes[0].id}/subjects`, {
      token: adminToken,
      body: {
        subjectId, gradingSchemeId: grading, assignedTeacherId: teacherId, status: 'ACTIVE',
        evaluations: [
          { type: 'WRITTEN', fullMarks: 20, examDate: '2026-11-20', startTime: '00:00', endTime: '23:59' },
          { type: 'ORAL', fullMarks: 20, examDate: '2026-11-20', startTime: '00:00', endTime: '23:59' },
        ],
      },
    })).body.data;
    marksheetId = configured.classes[0].subjects[0].marksheet.id;

    const teacherDetail = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    version = teacherDetail.version;
    teacherRowId = teacherDetail.rows[0].studentMarkId;
    componentId = teacherDetail.components[0].id;
    const adminDetail = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    adminRowId = adminDetail.rows[0].studentMarkId;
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

  it('keeps teacher and admin drafts separate, then promotes only the submitted draft', async () => {
    const teacherDetail = await call('GET', `/marks/${marksheetId}`, { token: teacherToken });
    const adminDetail = await call('GET', `/marks/${marksheetId}`, { token: adminToken });
    expect(teacherDetail.status).toBe(200);
    expect(adminDetail.status).toBe(200);
    expect(teacherRowId).not.toBe(adminRowId);
    expect(teacherDetail.body.data.draftOwner).toMatchObject({ isOwn: true });
    expect(adminDetail.body.data.draftOwner).toMatchObject({ isOwn: true });

    const teacherSave = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: version,
        partial: true,
        entries: [{ studentMarkId: teacherRowId, status: 'PRESENT', components: [
          { componentId, obtainedMarks: 10 },
        ] }],
      },
    });
    expect(teacherSave.status).toBe(200);
    version = teacherSave.body.data.version;

    const adminSave = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: adminToken,
      body: {
        expectedVersion: version,
        partial: true,
        entries: [{ studentMarkId: adminRowId, status: 'PRESENT', components: [
          { componentId, obtainedMarks: 15 },
        ] }],
      },
    });
    expect(adminSave.status).toBe(200);
    version = adminSave.body.data.version;

    const teacherAfter = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    const adminAfter = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(draftMark(teacherAfter)).toBe(10);
    expect(draftMark(adminAfter)).toBe(15);
    expect(acceptedMark(teacherAfter)).toBeNull();
    expect(acceptedMark(adminAfter)).toBeNull();

    const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: adminToken, body: { expectedVersion: version, componentId },
    });
    expect(submitted.status).toBe(200);
    version = submitted.body.data.version;

    const teacherReview = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(submittedMark(teacherReview)).toBe(15);
    expect(draftMark(teacherReview)).toBe(10);
    expect(teacherReview.submittedEvaluationIds).toContain(componentId);
    expect(teacherReview.pendingSubmission).toMatchObject({ submittedBy: adminId, isOwn: false });
    expect(teacherReview.draftOwner).toMatchObject({ id: teacherId, isOwn: true });
    const blockedEdit = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: version,
        partial: true,
        entries: [{ studentMarkId: teacherRowId, status: 'PRESENT', components: [
          { componentId, obtainedMarks: 12 },
        ] }],
      },
    });
    expect(blockedEdit.status).toBe(409);

    const verified = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken, body: { expectedVersion: version },
    });
    expect(verified.status).toBe(200);

    const teacherFinal = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    const adminFinal = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(acceptedMark(teacherFinal)).toBe(15);
    expect(acceptedMark(adminFinal)).toBe(15);
    expect(teacherFinal.pendingSubmission).toBeNull();

    // The teacher's unsubmitted draft survives. The approved admin submission
    // keeps its draft row but its submitted component value is cleared.
    const remainingDrafts = await db
      .select({
        ownerUserId: studentMarkDrafts.ownerUserId,
        obtainedMarks: studentMarkComponentDrafts.obtainedMarks,
      })
      .from(studentMarkDrafts)
      .leftJoin(
        studentMarkComponentDrafts,
        and(
          eq(studentMarkComponentDrafts.schoolId, studentMarkDrafts.schoolId),
          eq(studentMarkComponentDrafts.studentMarkId, studentMarkDrafts.id),
          eq(studentMarkComponentDrafts.assessmentComponentId, componentId),
        ),
      )
      .where(
        and(
          eq(studentMarkDrafts.schoolId, schoolId),
          eq(studentMarkDrafts.marksSheetId, marksheetId),
        ),
      );
    expect(remainingDrafts).toHaveLength(2);
    const teacherDraft = remainingDrafts.find((row) => row.ownerUserId === teacherId);
    const adminDraft = remainingDrafts.find((row) => row.ownerUserId === adminId);
    expect(Number(teacherDraft?.obtainedMarks)).toBe(10);
    expect(adminDraft?.obtainedMarks ?? null).toBeNull();
  });

  it('re-drafts verified marks from an import without changing approved marks', async () => {
    const before = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(before.status).toBe('VERIFIED');
    expect(acceptedMark(before)).toBe(15);

    const imported = await call('POST', `/marksheets/${marksheetId}/import`, {
      token: adminToken,
      body: {
        originalFilename: 'verified-redraft.xlsx',
        rows: [{
          sourceRow: 2,
          rollNumber: before.rows[0].rollNumber,
          studentName: before.rows[0].studentName,
          status: 'PRESENT',
          components: [{ componentId, obtainedMarks: 18 }],
        }],
      },
    });
    expect(imported.status).toBe(200);

    const after = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(after.status).toBe('DRAFT');
    expect(draftMark(after)).toBe(18);
    expect(acceptedMark(after)).toBe(15);
    expect(after.rows[0].lastUpdatedSource).toBe('EXCEL');

    // The teacher's private draft is untouched by the admin's re-draft.
    const teacherAfter = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(draftMark(teacherAfter)).toBe(10);
  });

  it('accepts other evaluation drafts while one evaluation awaits approval', async () => {
    const before = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    const oralComponentId = before.components.find(
      (component: any) => component.type === 'ORAL',
    )?.id as string;
    expect(oralComponentId).toBeTruthy();
    let currentVersion = before.version;

    const writtenSave = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{ studentMarkId: teacherRowId, status: 'PRESENT', components: [
          { componentId, obtainedMarks: 19 },
        ] }],
      },
    });
    expect(writtenSave.status).toBe(200);
    currentVersion = writtenSave.body.data.version;

    const writtenSubmit = await call('POST', `/marks/${marksheetId}/submit`, {
      token: teacherToken,
      body: { expectedVersion: currentVersion, componentId },
    });
    expect(writtenSubmit.status).toBe(200);
    currentVersion = writtenSubmit.body.data.version;

    const oralSave = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{ studentMarkId: teacherRowId, status: 'PRESENT', components: [
          { componentId: oralComponentId, obtainedMarks: 9 },
        ] }],
      },
    });
    expect(oralSave.status).toBe(200);
    currentVersion = oralSave.body.data.version;

    const during = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(during.status).toBe('SUBMITTED');
    expect(during.submittedEvaluationIds).toEqual([componentId]);
    expect(during.editableEvaluationIds).toContain(oralComponentId);
    expect(submittedMark(during)).toBe(19);
    expect(during.rows[0].components.find((item: any) => item.componentId === oralComponentId)?.obtainedMarks).toBe(9);

    const oralSubmit = await call('POST', `/marks/${marksheetId}/submit`, {
      token: teacherToken,
      body: { expectedVersion: currentVersion, componentId: oralComponentId },
    });
    expect(oralSubmit.status).toBe(200);
    currentVersion = oralSubmit.body.data.version;

    const verified = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken, body: { expectedVersion: currentVersion },
    });
    expect(verified.status).toBe(200);

    const final = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(acceptedMark(final)).toBe(19);
    expect(final.acceptedRows[0].components.find((item: any) => item.componentId === oralComponentId)?.obtainedMarks).toBe(9);
    expect(final.pendingSubmission).toBeNull();
  });

  it('approves, completes and re-drafts one evaluation without touching the other', async () => {
    const initial = await detailFor(adminToken);
    const oralComponentId = initial.components.find(
      (component: any) => component.type === 'ORAL',
    ).id as string;
    await ensureApproved(componentId, 19);
    const before = await ensureApproved(oralComponentId, 9);
    expect(statusOf(before, componentId)).toBe('COMPLETED');
    expect(statusOf(before, oralComponentId)).toBe('COMPLETED');
    let currentVersion = before.version;

    const reopened = await call('POST', `/marks/${marksheetId}/reopen`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId, reason: 'Recheck written marks' },
    });
    expect(reopened.status).toBe(200);
    currentVersion = reopened.body.data.version;
    const afterReopen = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(statusOf(afterReopen, componentId)).toBe('DRAFT');
    expect(statusOf(afterReopen, oralComponentId)).toBe('COMPLETED');
    expect(afterReopen.editableEvaluationIds).toContain(componentId);
    expect(acceptedMark(afterReopen)).toBe(19);

    const saved = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: adminToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{
          studentMarkId: afterReopen.rows[0].studentMarkId,
          status: 'PRESENT',
          components: [{ componentId, obtainedMarks: 17 }],
        }],
      },
    });
    expect(saved.status).toBe(200);
    currentVersion = saved.body.data.version;

    const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId },
    });
    expect(submitted.status).toBe(200);
    currentVersion = submitted.body.data.version;

    const approved = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId, complete: false },
    });
    expect(approved.status).toBe(200);
    currentVersion = approved.body.data.version;
    const approvedDetail = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    const written = approvedDetail.evaluationStatuses.find((row: any) => row.componentId === componentId);
    expect(written.status).toBe('APPROVED');
    expect(written.approvedAt).toBeTruthy();
    expect(written.completedAt).toBeNull();
    expect(acceptedMark(approvedDetail)).toBe(17);

    const completed = await call('POST', `/marks/${marksheetId}/complete`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId },
    });
    expect(completed.status).toBe(200);
    const final = (await call('GET', `/marks/${marksheetId}`, { token: adminToken })).body.data;
    expect(statusOf(final, componentId)).toBe('COMPLETED');
    expect(statusOf(final, oralComponentId)).toBe('COMPLETED');
    expect(final.evaluationStatuses.find((row: any) => row.componentId === componentId).completedAt).toBeTruthy();
    expect(acceptedMark(final)).toBe(17);
  });

  it('rejects only the submitted evaluation, then accepts its re-draft and resubmission', async () => {
    const initial = await detailFor(adminToken);
    const oralComponentId = initial.components.find(
      (component: any) => component.type === 'ORAL',
    ).id as string;
    await ensureApproved(componentId, 19);
    await ensureApproved(oralComponentId, 9);
    const before = await detailFor(teacherToken);
    const acceptedOral = (detail: any) =>
      detail.acceptedRows[0].components.find((item: any) => item.componentId === oralComponentId)
        ?.obtainedMarks ?? null;
    expect(statusOf(before, componentId)).toBe('COMPLETED');
    expect(statusOf(before, oralComponentId)).toBe('COMPLETED');
    let currentVersion = before.version;

    const reopened = await call('POST', `/marks/${marksheetId}/reopen`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId: oralComponentId, reason: 'Recheck oral marks' },
    });
    expect(reopened.status).toBe(200);
    currentVersion = reopened.body.data.version;
    const afterReopen = await detailFor(teacherToken);

    const saved = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{
          studentMarkId: afterReopen.rows[0].studentMarkId,
          status: 'PRESENT',
          components: [{ componentId: oralComponentId, obtainedMarks: 8 }],
        }],
      },
    });
    expect(saved.status).toBe(200);
    currentVersion = saved.body.data.version;

    const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: teacherToken,
      body: { expectedVersion: currentVersion, componentId: oralComponentId },
    });
    expect(submitted.status).toBe(200);
    currentVersion = submitted.body.data.version;

    const rejected = await call('POST', `/marks/${marksheetId}/reject`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId: oralComponentId, reason: 'Evidence missing' },
    });
    expect(rejected.status).toBe(200);
    currentVersion = rejected.body.data.version;
    const afterReject = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(statusOf(afterReject, oralComponentId)).toBe('REJECTED');
    expect(statusOf(afterReject, componentId)).toBe('COMPLETED');
    expect(acceptedOral(afterReject)).toBe(9);
    expect(afterReject.submittedEvaluationIds).toEqual([]);

    const resaved = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: teacherToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{
          studentMarkId: afterReject.rows[0].studentMarkId,
          status: 'PRESENT',
          components: [{ componentId: oralComponentId, obtainedMarks: 7 }],
        }],
      },
    });
    expect(resaved.status).toBe(200);
    currentVersion = resaved.body.data.version;

    const resubmitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: teacherToken,
      body: { expectedVersion: currentVersion, componentId: oralComponentId },
    });
    expect(resubmitted.status).toBe(200);
    currentVersion = resubmitted.body.data.version;

    const verified = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken,
      body: { expectedVersion: currentVersion },
    });
    expect(verified.status).toBe(200);
    const final = (await call('GET', `/marks/${marksheetId}`, { token: teacherToken })).body.data;
    expect(statusOf(final, componentId)).toBe('COMPLETED');
    expect(statusOf(final, oralComponentId)).toBe('COMPLETED');
    expect(acceptedOral(final)).toBe(7);
    expect(final.pendingSubmission).toBeNull();
  });

  it('treats an APPROVED evaluation as publication-ready without completion', async () => {
    const initial = await detailFor(adminToken);
    const oralComponentId = initial.components.find(
      (component: any) => component.type === 'ORAL',
    ).id as string;
    await ensureApproved(componentId, 19);
    await ensureApproved(oralComponentId, 9);
    let currentVersion = (await detailFor(adminToken)).version;

    const reopened = await call('POST', `/marks/${marksheetId}/reopen`, {
      token: adminToken,
      body: {
        expectedVersion: currentVersion,
        componentId,
        reason: 'Approve without final completion',
      },
    });
    expect(reopened.status).toBe(200);
    currentVersion = reopened.body.data.version;
    const draftDetail = await detailFor(adminToken);

    const saved = await call('PATCH', `/marks/${marksheetId}/entries`, {
      token: adminToken,
      body: {
        expectedVersion: currentVersion,
        partial: true,
        entries: [{
          studentMarkId: draftDetail.rows[0].studentMarkId,
          status: 'PRESENT',
          components: [{ componentId, obtainedMarks: 18 }],
        }],
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    currentVersion = saved.body.data.version;

    const submitted = await call('POST', `/marks/${marksheetId}/submit`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId },
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    currentVersion = submitted.body.data.version;

    const approved = await call('POST', `/marks/${marksheetId}/verify`, {
      token: adminToken,
      body: { expectedVersion: currentVersion, componentId, complete: false },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const approvedDetail = await detailFor(adminToken);
    expect(statusOf(approvedDetail, componentId)).toBe('APPROVED');
    expect(statusOf(approvedDetail, oralComponentId)).toBe('COMPLETED');

    const readiness = await call(
      'GET',
      `/results/publications/readiness?publicationType=EXAM_CLASS&academicYearId=${academicYearId}&examinationId=${examId}&classId=${classId}`,
      { token: adminToken },
    );
    expect(readiness.status, JSON.stringify(readiness.body)).toBe(200);
    expect(readiness.body.data.ready).toBe(true);
    expect(readiness.body.data.report).toMatchObject({
      pendingMarksheets: 0,
      rejectedMarksheets: 0,
      unverifiedMarksheets: 0,
    });
  });
});
