import type { School, User } from '../../db/schema/index.js';
import type { SessionContext } from './auth.repository.js';
import type { AuthContext } from './auth.types.js';

export function toAuthContext(context: SessionContext): AuthContext {
  return {
    user: {
      id: context.user.id,
      schoolId: context.user.schoolId,
      role: context.user.role,
      email: context.user.email,
      fullName: context.user.fullName,
      phone: context.user.phone,
      status: context.user.status,
      emailVerifiedAt: context.user.emailVerifiedAt,
      teacherCode: context.user.teacherCode,
      designation: context.user.designation,
      qualification: context.user.qualification,
      address: context.user.address,
      // Image fields are intentionally not loaded on the hot auth path. Routes
      // that need them (e.g. GET /auth/me) read the full row explicitly.
      photoDataUrl: null,
      signatureDataUrl: null,
    },
    school: {
      id: context.school.id,
      name: context.school.name,
      slug: context.school.slug,
      motto: context.school.motto,
      branchName: context.school.branchName,
      udiseCode: context.school.udiseCode,
      logoKey: context.school.logoKey,
      logoDataUrl: null,
      timezone: context.school.timezone,
      status: context.school.status,
    },
    sessionId: context.session.id,
  };
}

type UserSummarySource = Pick<
  User,
  | 'id'
  | 'role'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'status'
  | 'emailVerifiedAt'
  | 'teacherCode'
  | 'designation'
  | 'qualification'
  | 'address'
  | 'photoDataUrl'
  | 'signatureDataUrl'
>;

type SchoolSummarySource = Pick<
  School,
  | 'id'
  | 'name'
  | 'slug'
  | 'motto'
  | 'branchName'
  | 'udiseCode'
  | 'logoDataUrl'
  | 'timezone'
  | 'status'
>;

export function userSummary(user: UserSummarySource) {
  return {
    id: user.id,
    role: user.role,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
    teacherCode: user.teacherCode,
    designation: user.designation,
    qualification: user.qualification,
    address: user.address,
    photoDataUrl: user.photoDataUrl,
    signatureDataUrl: user.signatureDataUrl,
  };
}

export function schoolSummary(school: SchoolSummarySource) {
  return {
    id: school.id,
    name: school.name,
    slug: school.slug,
    motto: school.motto,
    branchName: school.branchName,
    udiseCode: school.udiseCode,
    logoUrl: school.logoDataUrl,
    timezone: school.timezone,
    status: school.status,
  };
}
