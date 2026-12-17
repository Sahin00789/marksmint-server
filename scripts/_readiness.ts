import 'dotenv/config';
import { getReadiness } from '../src/modules/results/results.service.js';
import { closeDatabase } from '../src/db/db.js';
import type { AuthContext } from '../src/modules/auth/auth.types.js';

const auth: AuthContext = {
  user: {
    id: '4f82bd0b-374a-405d-b35e-93439a35e405',
    schoolId: 'f40c2cab-2fbc-45a0-a557-a3e0ad1e2a0c',
    role: 'SCHOOL_ADMIN',
    email: 'akib@als.in',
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
    id: 'f40c2cab-2fbc-45a0-a557-a3e0ad1e2a0c',
    name: 'Dina Public School',
    slug: 'dina-public-school',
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

try {
  const readiness = await getReadiness(auth, {
    publicationType: 'EXAM_CLASS',
    academicYearId: 'a9ce1cef-f36e-4a57-8a43-f6b2defa8d13',
    examinationId: '271254fd-146f-42e3-b879-dee66fef2821',
    page: 1,
    pageSize: 50,
  });
  console.log(JSON.stringify(readiness, null, 2));
} catch (error) {
  console.log('ERROR ctor:', error?.constructor?.name);
  console.log('ERROR name:', error?.name);
  console.log('ERROR code:', error?.code);
  console.log('ERROR message:', error?.message);
  console.log('ERROR payload:', JSON.stringify(error?.payload, null, 2));
  console.log('CAUSE ctor:', error?.cause?.constructor?.name);
  console.log('CAUSE code:', error?.cause?.code);
  console.log('CAUSE message:', error?.cause?.message);
}

await closeDatabase();
