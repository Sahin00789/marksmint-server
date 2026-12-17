import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  academicYears,
  authTokens,
  schools,
  userSessions,
  users,
  type AcademicYear,
  type AuthToken,
  type School,
  type User,
  type UserSession,
} from '../../db/schema/index.js';
import type { UserRole } from './auth.types.js';

export interface UserWithSchool {
  user: User;
  school: School;
}

export async function findUserByEmail(email: string): Promise<UserWithSchool | null> {
  const rows = await db
    .select({ user: users, school: schools })
    .from(users)
    .innerJoin(schools, eq(schools.id, users.schoolId))
    .where(eq(users.email, email))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserById(userId: string): Promise<UserWithSchool | null> {
  const rows = await db
    .select({ user: users, school: schools })
    .from(users)
    .innerJoin(schools, eq(schools.id, users.schoolId))
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserByGoogleId(googleId: string): Promise<UserWithSchool | null> {
  const rows = await db
    .select({ user: users, school: schools })
    .from(users)
    .innerJoin(schools, eq(schools.id, users.schoolId))
    .where(eq(users.googleId, googleId))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateUserGoogleId(
  executor: DbExecutor,
  userId: string,
  googleId: string,
): Promise<void> {
  await executor
    .update(users)
    .set({ googleId })
    .where(eq(users.id, userId));
}

export async function updateUserProfile(
  executor: DbExecutor,
  userId: string,
  patch: {
    fullName?: string;
    phone?: string | null;
    designation?: string | null;
    qualification?: string | null;
    address?: string | null;
    photoDataUrl?: string | null;
    photoPublicId?: string | null;
    signatureDataUrl?: string | null;
    signaturePublicId?: string | null;
  },
): Promise<User> {
  const [updated] = await executor
    .update(users)
    .set(patch)
    .where(eq(users.id, userId))
    .returning();
  if (!updated) throw new Error('Failed to update user profile');
  return updated;
}

export interface NewUserInput {
  schoolId: string;
  role: UserRole;
  email: string;
  googleId: string | null;
  fullName: string;
  phone: string | null;
  status: User['status'];
  emailVerifiedAt: Date | null;
}

export async function insertUser(executor: DbExecutor, input: NewUserInput): Promise<User> {
  const [row] = await executor.insert(users).values(input).returning();
  if (!row) throw new Error('Failed to create user');
  return row;
}

export async function findActiveAcademicYear(schoolId: string): Promise<AcademicYear | null> {  const rows = await db
    .select()
    .from(academicYears)
    .where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.status, 'ACTIVE')))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Minimal fields needed to authorise a request. Deliberately excludes large
 * profile image / school logo columns: this join runs on every authenticated
 * request, so selecting them would transfer hundreds of KB per call.
 */
export interface SessionContext {
  session: Pick<UserSession, 'id' | 'revokedAt' | 'expiresAt'>;
  user: Pick<
    User,
    | 'id'
    | 'schoolId'
    | 'role'
    | 'email'
    | 'fullName'
    | 'phone'
    | 'status'
    | 'emailVerifiedAt'
    | 'teacherCode'
    | 'designation'
    | 'qualification'
    | 'address'
  >;
  school: Pick<
    School,
    'id' | 'name' | 'slug' | 'motto' | 'branchName' | 'udiseCode' | 'logoKey' | 'timezone' | 'status'
  >;
}

export async function findSessionContext(
  sessionId: string,
  userId: string,
): Promise<SessionContext | null> {
  const rows = await db
    .select({
      session: {
        id: userSessions.id,
        revokedAt: userSessions.revokedAt,
        expiresAt: userSessions.expiresAt,
      },
      user: {
        id: users.id,
        schoolId: users.schoolId,
        role: users.role,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        status: users.status,
        emailVerifiedAt: users.emailVerifiedAt,
        teacherCode: users.teacherCode,
        designation: users.designation,
        qualification: users.qualification,
        address: users.address,
      },
      school: {
        id: schools.id,
        name: schools.name,
        slug: schools.slug,
        motto: schools.motto,
        branchName: schools.branchName,
        udiseCode: schools.udiseCode,
        logoKey: schools.logoKey,
        timezone: schools.timezone,
        status: schools.status,
      },
    })
    .from(userSessions)
    .innerJoin(
      users,
      and(eq(users.id, userSessions.userId), eq(users.schoolId, userSessions.schoolId)),
    )
    .innerJoin(schools, eq(schools.id, users.schoolId))
    .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findSessionByRefreshHash(
  executor: DbExecutor,
  refreshTokenHash: string,
  lock = false,
): Promise<UserSession | null> {
  const base = executor
    .select()
    .from(userSessions)
    .where(eq(userSessions.refreshTokenHash, refreshTokenHash))
    .limit(1);
  const rows = await (lock ? base.for('update') : base);
  return rows[0] ?? null;
}

export interface NewSessionInput {
  id: string;
  schoolId: string;
  userId: string;
  familyId: string;
  rotatedFromId: string | null;
  refreshTokenHash: string;
  csrfTokenHash: string;
  deviceId: string;
  expiresAt: Date;
  ipHash: string | null;
  userAgent: string | null;
}

export async function insertSession(
  executor: DbExecutor,
  input: NewSessionInput,
): Promise<UserSession> {
  const [row] = await executor.insert(userSessions).values(input).returning();
  if (!row) throw new Error('Failed to create session');
  return row;
}

/** Finds the single active sign-in for a device (the unique partial index guarantees at most one). */
export async function findActiveSessionByDevice(
  executor: DbExecutor,
  userId: string,
  deviceId: string,
  lock = false,
): Promise<UserSession | null> {
  const base = executor
    .select()
    .from(userSessions)
    .where(
      and(
        eq(userSessions.userId, userId),
        eq(userSessions.deviceId, deviceId),
        isNull(userSessions.revokedAt),
      ),
    )
    .limit(1);
  const rows = await (lock ? base.for('update') : base);
  return rows[0] ?? null;
}

export interface SessionRotation {
  refreshTokenHash: string;
  csrfTokenHash: string;
  expiresAt: Date;
  ipHash: string | null;
  userAgent: string | null;
  lastUsedAt: Date;
}

/**
 * Rotates a refresh token in place so one device always maps to one session row.
 * The session id is preserved, keeping any in-flight access tokens valid.
 */
export async function rotateSessionInPlace(
  executor: DbExecutor,
  sessionId: string,
  rotation: SessionRotation,
): Promise<UserSession> {
  const [row] = await executor
    .update(userSessions)
    .set({
      refreshTokenHash: rotation.refreshTokenHash,
      csrfTokenHash: rotation.csrfTokenHash,
      expiresAt: rotation.expiresAt,
      ipHash: rotation.ipHash,
      userAgent: rotation.userAgent,
      lastUsedAt: rotation.lastUsedAt,
      rotatedAt: null,
      rotatedFromId: null,
    })
    .where(eq(userSessions.id, sessionId))
    .returning();
  if (!row) throw new Error('Failed to rotate session');
  return row;
}

export async function revokeSessionFamily(
  executor: DbExecutor,
  familyId: string,
  reason: string,
  reuseDetectedAt: Date | null = null,
): Promise<number> {
  const rows = await executor
    .update(userSessions)
    .set({
      revokedAt: new Date(),
      revokedReason: reason,
      ...(reuseDetectedAt ? { reuseDetectedAt } : {}),
    })
    .where(and(eq(userSessions.familyId, familyId), isNull(userSessions.revokedAt)))
    .returning({ id: userSessions.id });
  return rows.length;
}

export async function revokeSession(
  executor: DbExecutor,
  sessionId: string,
  reason: string,
): Promise<void> {
  await executor
    .update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(and(eq(userSessions.id, sessionId), isNull(userSessions.revokedAt)));
}

export async function revokeUserSessions(
  executor: DbExecutor,
  userId: string,
  reason: string,
  exceptSessionId?: string,
): Promise<number> {
  const conditions = [eq(userSessions.userId, userId), isNull(userSessions.revokedAt)];
  if (exceptSessionId) {
    conditions.push(sql`${userSessions.id} <> ${exceptSessionId}`);
  }
  const rows = await executor
    .update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(and(...conditions))
    .returning({ id: userSessions.id });
  return rows.length;
}

export async function listUserSessions(userId: string): Promise<UserSession[]> {
  return db
    .select()
    .from(userSessions)
    .where(
      and(
        eq(userSessions.userId, userId),
        isNull(userSessions.revokedAt),
        // Expired rows are not active sign-ins and stay out of the devices card.
        gt(userSessions.expiresAt, sql`now()`),
      ),
    )
    .orderBy(desc(userSessions.createdAt));
}

export async function findUserSession(userId: string, sessionId: string): Promise<UserSession | null> {
  const rows = await db
    .select()
    .from(userSessions)
    .where(and(eq(userSessions.userId, userId), eq(userSessions.id, sessionId)))
    .limit(1);
  return rows[0] ?? null;
}

export interface NewAuthTokenInput {
  schoolId: string;
  userId: string;
  purpose: AuthToken['purpose'];
  tokenHash: string;
  expiresAt: Date;
  createdIpHash: string | null;
}

export async function insertAuthToken(
  executor: DbExecutor,
  input: NewAuthTokenInput,
): Promise<AuthToken> {
  const [row] = await executor.insert(authTokens).values(input).returning();
  if (!row) throw new Error('Failed to create auth token');
  return row;
}

export async function findAuthTokenForUpdate(
  executor: DbExecutor,
  tokenHash: string,
  purpose: AuthToken['purpose'],
): Promise<AuthToken | null> {
  const rows = await executor
    .select()
    .from(authTokens)
    .where(
      and(
        eq(authTokens.tokenHash, tokenHash),
        eq(authTokens.purpose, purpose),
        isNull(authTokens.consumedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .limit(1)
    .for('update');
  return rows[0] ?? null;
}

export async function markAuthTokenConsumed(
  executor: DbExecutor,
  tokenId: string,
): Promise<void> {
  await executor
    .update(authTokens)
    .set({ consumedAt: new Date() })
    .where(and(eq(authTokens.id, tokenId), isNull(authTokens.consumedAt)));
}

export async function invalidateAuthTokens(
  executor: DbExecutor,
  userId: string,
  purpose: AuthToken['purpose'],
): Promise<void> {
  await executor
    .update(authTokens)
    .set({ consumedAt: new Date() })
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.purpose, purpose),
        isNull(authTokens.consumedAt),
      ),
    );
}

export async function countRecentTokens(
  userId: string,
  purpose: AuthToken['purpose'],
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(authTokens)
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.purpose, purpose),
        gt(authTokens.createdAt, since),
      ),
    );
  return row?.count ?? 0;
}

export async function markEmailVerified(
  executor: DbExecutor,
  userId: string,
): Promise<void> {
  await executor
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}

export async function recordSuccessfulLogin(
  executor: DbExecutor,
  userId: string,
): Promise<void> {
  await executor
    .update(users)
    .set({ lastLoginAt: new Date(), failedLoginAttempts: 0, lockedUntil: null })
    .where(eq(users.id, userId));
}

/**
 * Atomic increment so parallel bad attempts cannot reset each other's count.
 * An expired lock restarts the counter at 1 instead of re-locking immediately.
 */
export async function recordFailedLoginAttempt(
  executor: DbExecutor,
  userId: string,
  maxAttempts: number,
  lockUntil: Date,
): Promise<{ attempts: number; locked: boolean }> {
  const [updated] = await executor
    .update(users)
    .set({
      failedLoginAttempts: sql`case when ${users.lockedUntil} is not null and ${users.lockedUntil} <= now() then 1 else ${users.failedLoginAttempts} + 1 end`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning({ failedLoginAttempts: users.failedLoginAttempts });

  const attempts = updated?.failedLoginAttempts ?? 0;
  if (attempts >= maxAttempts) {
    await executor
      .update(users)
      .set({ lockedUntil: lockUntil })
      .where(eq(users.id, userId));
    return { attempts, locked: true };
  }
  return { attempts, locked: false };
}
