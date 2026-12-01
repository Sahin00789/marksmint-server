export type UserRole = 'SCHOOL_ADMIN' | 'TEACHER';
export type UserStatus = 'ACTIVE' | 'INACTIVE' | 'LOCKED';
export type SchoolStatus = 'ACTIVE' | 'SUSPENDED';

export interface AuthUser {
  id: string;
  schoolId: string;
  role: UserRole;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  teacherCode: string | null;
  designation: string | null;
  qualification: string | null;
  address: string | null;
  photoDataUrl: string | null;
  signatureDataUrl: string | null;
}

export interface AuthSchool {
  id: string;
  name: string;
  slug: string;
  motto: string | null;
  branchName: string | null;
  udiseCode: string | null;
  logoKey: string | null;
  logoDataUrl: string | null;
  timezone: string;
  status: SchoolStatus;
}

export interface AuthContext {
  user: AuthUser;
  school: AuthSchool;
  sessionId: string;
}

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}
