import 'dotenv/config';
import { getReadiness, publishExamClass } from '../src/modules/results/results.service.js';
import { closeDatabase } from '../src/db/db.js';
import type { AuthContext } from '../src/modules/auth/auth.types.js';

const [schoolId, userId, academicYearId, examinationId, mode] = process.argv.slice(2);
if (!schoolId || !userId || !academicYearId || !examinationId) {
  throw new Error('usage: tsx _publish-try.ts <schoolId> <userId> <academicYearId> <examinationId> [publish]');
}

const auth: AuthContext = {
  user: {
    id: userId,
    schoolId,
    role: 'SCHOOL_ADMIN',
    email: 'test@example.test',
    fullName: 'Admin',
    phone: null,
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    teacherCode: null,
    designation: null,
    qualification: null,
    address: null,
    photoDataUrl: null,
    signatureDataUrl: null,
  },
  school: {
    id: schoolId,
    name: 'School',
    slug: 'school',
    motto: null,
    branchName: null,
    udiseCode: null,
    logoKey: null,
    logoDataUrl: null,
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
  },
  sessionId: 'test',
};

function report(label: string, error: any) {
  console.log(`\n${label} ERROR ctor:`, error?.constructor?.name);
  console.log(`${label} ERROR name:`, error?.name);
  console.log(`${label} ERROR code:`, error?.code);
  console.log(`${label} ERROR message:`, error?.message);
  console.log(`${label} ERROR payload:`, JSON.stringify(error?.payload, null, 2));
  let cause = error?.cause;
  let depth = 0;
  while (cause && depth < 5) {
    console.log(`${label} CAUSE[${depth}] ctor:`, cause?.constructor?.name);
    console.log(`${label} CAUSE[${depth}] code:`, cause?.code);
    console.log(`${label} CAUSE[${depth}] message:`, String(cause?.message).split('\n')[0]);
    console.log(`${label} CAUSE[${depth}] constraint:`, cause?.constraint);
    console.log(`${label} CAUSE[${depth}] table:`, cause?.table);
    cause = cause?.cause;
    depth += 1;
  }
}

try {
  const readiness = await getReadiness(auth, {
    publicationType: 'EXAM_CLASS',
    academicYearId,
    examinationId,
    page: 1,
    pageSize: 50,
  });
  console.log('READINESS OK:', JSON.stringify(readiness, null, 2));
} catch (error) {
  report('READINESS', error);
}

if (mode === 'publish') {
  try {
    const result = await publishExamClass(
      auth,
      {
        publicationType: 'EXAM_CLASS',
        academicYearId,
        examinationId,
        classId: null,
      },
      { requestId: 'test', ipHash: 'test', userAgent: 'test' },
    );
    console.log('PUBLISH OK:', JSON.stringify(result, null, 2));
  } catch (error) {
    report('PUBLISH', error);
  }
}

await closeDatabase();
