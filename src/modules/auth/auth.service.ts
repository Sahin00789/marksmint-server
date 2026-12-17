import { randomUUID } from 'node:crypto';
import { env, primaryAppOrigin } from '../../config/env.js';
import { db } from '../../db/db.js';
import type { User } from '../../db/schema/index.js';
import {
  generateOpaqueToken,
  generateOtpCode,
  hmacSha256Hex,
  safeEqualHex,
  sha256Hex,
} from '../../shared/crypto.js';
import {
  accountLocked,
  AppError,
  csrfInvalid,
  duplicate,
  invalidCredentials,
  notFound,
  sessionRevoked,
  validationError,
} from '../../shared/errors.js';
import {
  loginOtpEmail,
  queueMail,
  registrationOtpEmail,
  schoolAdminWelcomeEmail,
  verificationEmail,
} from '../../shared/mailer.js';
import {
  deleteImageFromCloudinary,
  uploadUserImageToCloudinary,
} from '../../shared/cloudinary.js';
import { isValidSlug, slugify } from '../../shared/slug.js';
import { addMinutes, isExpired } from '../../shared/time.js';
import { clearAuthCache, invalidateAuthSession, invalidateUserAuth } from '../../shared/auth-cache.js';
import { uniqueViolationConstraint } from '../../shared/database.js';
import {
  createSchool,
  findSchoolBySlug,
  findSchoolIdentityConflict,
  seedSchoolDefaults,
} from '../school/school.repository.js';
import {
  isSchoolIdentityIndex,
  normalizeSchoolBranch,
  schoolIdentityDuplicate,
} from '../school/school.identity.js';
import { verifyGoogleIdToken } from './google.service.js';
import { schoolSummary, userSummary } from './auth.mapper.js';
import * as repo from './auth.repository.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  EMAIL_VERIFICATION_TTL_MS,
  LOGIN_EMAIL_CHALLENGE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  REGISTRATION_EMAIL_CHALLENGE_TTL_SECONDS,
  deriveCsrfToken,
  issueRegistrationTicket,
  readLoginEmailChallenge,
  readRegistrationEmailChallenge,
  readRegistrationTicket,
  signAccessToken,
  signLoginEmailChallenge,
  signRegistrationEmailChallenge,
  verifyCsrfToken,
} from './auth.tokens.js';
import type { AuthContext } from './auth.types.js';
import { LOGIN_LOCKOUT_MINUTES, MAX_FAILED_LOGIN_ATTEMPTS } from './auth.limits.js';

export type LoginRole = 'SCHOOL_ADMIN' | 'TEACHER';

/** Shared lock check so every sign-in path behaves the same way. */
function assertAccountNotLocked(user: Pick<User, 'status' | 'lockedUntil'>): void {
  if (user.status === 'LOCKED' || (user.lockedUntil && !isExpired(user.lockedUntil))) {
    throw accountLocked();
  }
}

/** Returns true when this failure crossed the lockout threshold. */
async function registerFailedLogin(userId: string): Promise<boolean> {
  const { locked } = await repo.recordFailedLoginAttempt(
    db,
    userId,
    MAX_FAILED_LOGIN_ATTEMPTS,
    addMinutes(new Date(), LOGIN_LOCKOUT_MINUTES),
  );
  return locked;
}

/** Messages that tell the user exactly why their role cannot sign them in. */
function unregisteredAccountMessage(role: LoginRole | undefined, via: 'GOOGLE' | 'EMAIL') {
  const source = via === 'GOOGLE' ? 'with this Google account' : 'with this email';
  if (role === 'SCHOOL_ADMIN') {
    return `You are not registered as a School Admin ${source}. Register your school to get started.`;
  }
  if (role === 'TEACHER') {
    return `You have not been added as a teacher ${source}. Ask your school administrator to add you.`;
  }
  return via === 'GOOGLE'
    ? 'No MarksMint account found with this Google email. Register your school or ask your administrator to add you.'
    : 'No account found with this email address. Please check the address or register your school.';
}

function roleMismatchMessage(actualRole: LoginRole, verb: string) {
  if (actualRole === 'TEACHER') {
    return `You are not registered as a School Admin. This email belongs to a Teacher account — switch to Teacher to ${verb}.`;
  }
  return `You have not been added as a teacher. This email belongs to a School Admin account — switch to School Admin to ${verb}.`;
}

export interface RequestMeta {
  requestId: string;
  ipHash: string | null;
  userAgent: string | null;
}

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  csrfToken: string;
  refreshToken: string;
  /**
   * Only present on the bootstrap refresh: lets a cold page load skip the
   * follow-up /auth/me round trip.
   */
  profile?: ProfilePayload;
}

export interface ProfilePayload {
  user: ReturnType<typeof userSummary>;
  school: ReturnType<typeof schoolSummary>;
  activeAcademicYear: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
  } | null;
  permissions: {
    canManageSchool: boolean;
    canPublishResults: boolean;
    canManageTeachers: boolean;
  };
}

function profilePayload(
  full: {
    user: Parameters<typeof userSummary>[0];
    school: Parameters<typeof schoolSummary>[0];
  },
  activeYear: { id: string; name: string; startDate: string; endDate: string } | null,
  role: 'SCHOOL_ADMIN' | 'TEACHER',
): ProfilePayload {
  const isAdmin = role === 'SCHOOL_ADMIN';
  return {
    user: userSummary(full.user),
    school: schoolSummary(full.school),
    activeAcademicYear: activeYear
      ? {
          id: activeYear.id,
          name: activeYear.name,
          startDate: activeYear.startDate,
          endDate: activeYear.endDate,
        }
      : null,
    permissions: {
      canManageSchool: isAdmin,
      canPublishResults: isAdmin,
      canManageTeachers: isAdmin,
    },
  };
}

async function issueSession(
  executor: Parameters<typeof repo.insertSession>[0],
  params: {
    schoolId: string;
    userId: string;
    familyId?: string;
    rotatedFromId?: string | null;
    deviceId?: string;
    /** Session row being refreshed; a new sign-in always gets a fresh id. */
    sessionId?: string;
    /** Refresh rotates the existing row; a new sign-in replaces it entirely. */
    mode?: 'signin' | 'refresh';
  },
  meta: RequestMeta,
): Promise<IssuedSession> {
  const refresh = generateOpaqueToken();
  const deviceId = params.deviceId ?? 'web';
  const now = new Date();

  const mode = params.mode ?? 'signin';
  const existing = await repo.findActiveSessionByDevice(executor, params.userId, deviceId, true);

  // The CSRF token is a stable function of the session id. Refresh keeps the
  // same row, so every tab keeps a token that stays valid across rotations.
  const sessionId =
    mode === 'refresh' ? (existing?.id ?? params.sessionId ?? randomUUID()) : randomUUID();
  const csrfToken = deriveCsrfToken(sessionId);

  const rotation: repo.SessionRotation = {
    refreshTokenHash: refresh.hash,
    // Keep the hash on refresh so a token issued before the session adopted
    // derived tokens still verifies; new sessions store the derived hash.
    csrfTokenHash:
      mode === 'refresh' && existing ? existing.csrfTokenHash : sha256Hex(csrfToken),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
    lastUsedAt: now,
  };

  // Refresh rotation keeps the row (and therefore the session id and any
  // in-flight access tokens) while replacing the refresh token hash.
  if (mode === 'refresh' && existing) {
    const session = await repo.rotateSessionInPlace(executor, existing.id, rotation);
    return buildIssuedSession(params.userId, session, refresh.token, csrfToken);
  }

  // A new sign-in must retire the previous session for this device: revoking
  // the row means its old access token (bound to that session id) is rejected
  // on the next authenticated request, not just its old refresh token.
  if (existing) {
    await repo.revokeSession(executor, existing.id, 'REPLACED_BY_NEW_SIGNIN');
    invalidateAuthSession(existing.id);
  }

  const session = await repo.insertSession(executor, {
    id: sessionId,
    schoolId: params.schoolId,
    userId: params.userId,
    familyId: mode === 'refresh' ? (params.familyId ?? randomUUID()) : randomUUID(),
    rotatedFromId:
      mode === 'refresh' ? (params.rotatedFromId ?? null) : (existing?.id ?? null),
    deviceId,
    ...rotation,
  });

  return buildIssuedSession(params.userId, session, refresh.token, csrfToken);
}

async function buildIssuedSession(
  userId: string,
  session: { id: string },
  refreshToken: string,
  csrfToken: string,
): Promise<IssuedSession> {
  const accessToken = await signAccessToken({
    userId,
    sessionId: session.id,
  });
  return {
    accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    csrfToken,
    refreshToken,
  };
}

async function resolveSlug(schoolName: string, requested: string | undefined): Promise<string> {
  if (requested !== undefined) {
    const slug = requested.trim().toLowerCase();
    if (!isValidSlug(slug)) {
      throw validationError('The slug is not valid.', [
        {
          path: 'slug',
          message: 'Use 3–60 lowercase letters, numbers and single hyphens.',
        },
      ]);
    }
    if (await findSchoolBySlug(slug)) {
      throw duplicate('That school slug is already in use.', [
        { path: 'slug', message: 'This slug is already taken.' },
      ]);
    }
    return slug;
  }

  const base = slugify(schoolName) || 'school';
  let candidate = base;
  let suffix = 1;
  while (await findSchoolBySlug(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`.slice(0, 60);
  }
  return candidate;
}

export interface RegisterSchoolInput {
  registrationToken: string;
  schoolName: string;
  branchName?: string;
  slug?: string;
  adminFullName: string;
  email: string;
  phone?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district: string;
  block: string;
  state: string;
  postalCode: string;
  country?: string;
  timezone?: string;
}

const DEFAULT_SCHOOL_TIMEZONE = 'Asia/Kolkata';

export async function startRegistrationEmailVerification(
  emailInput: string,
): Promise<{
  email: string;
  challengeToken: string;
  expiresInSeconds: number;
  devCode?: string;
}> {
  const email = emailInput.trim().toLowerCase();
  if (await repo.findUserByEmail(email)) {
    throw duplicate('An account with this email already exists. Sign in instead.', [
      { path: 'email', message: 'This email is already registered.' },
    ]);
  }

  const code = generateOtpCode(6);
  const codeHash = hmacSha256Hex(env.JWT_SECRET, `${email}:${code}`);
  const challengeToken = await signRegistrationEmailChallenge({ email, codeHash });

  queueMail({
    to: email,
    ...registrationOtpEmail(code, `${primaryAppOrigin}/auth/register`),
  });

  return {
    email,
    challengeToken,
    expiresInSeconds: REGISTRATION_EMAIL_CHALLENGE_TTL_SECONDS,
    ...(env.NODE_ENV !== 'production' ? { devCode: code } : {}),
  };
}

export async function verifyRegistrationEmailCode(
  challengeToken: string,
  code: string,
): Promise<{ registrationToken: string; email: string; method: 'EMAIL_OTP' }> {
  const challenge = await readRegistrationEmailChallenge(challengeToken);
  const expectedHash = hmacSha256Hex(env.JWT_SECRET, `${challenge.email}:${code.trim()}`);

  if (!safeEqualHex(expectedHash, challenge.codeHash)) {
    throw validationError('That verification code is incorrect. Please check and try again.', [
      { path: 'code', message: 'Incorrect verification code.' },
    ]);
  }

  if (await repo.findUserByEmail(challenge.email)) {
    throw duplicate('An account with this email already exists. Sign in instead.', [
      { path: 'email', message: 'This email is already registered.' },
    ]);
  }

  const registrationToken = await issueRegistrationTicket({
    email: challenge.email,
    method: 'EMAIL_OTP',
  });

  return { registrationToken, email: challenge.email, method: 'EMAIL_OTP' };
}

export async function verifyRegistrationGoogleCode(
  idToken: string,
  nonce: string,
  cookieNonce: string | undefined,
): Promise<{
  registrationToken: string;
  email: string;
  method: 'GOOGLE';
  name?: string;
  picture?: string;
}> {
  const profile = await verifyGoogleIdToken(idToken, nonce, cookieNonce);

  if (await repo.findUserByEmail(profile.email)) {
    throw duplicate('An account with this email already exists. Sign in instead.', [
      { path: 'email', message: 'This email is already registered.' },
    ]);
  }

  const registrationToken = await issueRegistrationTicket({
    email: profile.email,
    method: 'GOOGLE',
    ...(profile.name ? { name: profile.name } : {}),
    ...(profile.googleId ? { googleId: profile.googleId } : {}),
  });

  return {
    registrationToken,
    email: profile.email,
    method: 'GOOGLE',
    ...(profile.name ? { name: profile.name } : {}),
    ...(profile.picture ? { picture: profile.picture } : {}),
  };
}

/**
 * Cheap availability probe for the registration form. Returns only booleans so
 * it cannot be used to enumerate branch names.
 */
export async function checkSchoolIdentity(nameInput: string, branchInput?: string) {
  const name = nameInput.trim();
  const branchName = normalizeSchoolBranch(branchInput);

  const [nameOwner, branchOwner] = await Promise.all([
    findSchoolIdentityConflict(name, null),
    branchName ? findSchoolIdentityConflict(name, branchName) : Promise.resolve(null),
  ]);

  return {
    nameExists: nameOwner !== null,
    branchExists: branchOwner !== null,
  };
}

export async function registerSchool(
  input: RegisterSchoolInput,
  meta: RequestMeta,
  deviceId?: string,
) {
  const email = input.email.trim().toLowerCase();
  const ticket = await readRegistrationTicket(input.registrationToken);

  if (ticket.email !== email) {
    throw validationError('The verified email does not match this registration.', [
      { path: 'email', message: 'Use the email address you verified.' },
    ]);
  }

  if (await repo.findUserByEmail(email)) {
    throw duplicate('An account with this email already exists.', [
      { path: 'email', message: 'This email is already registered.' },
    ]);
  }

  const branchName = normalizeSchoolBranch(input.branchName);
  if (await findSchoolIdentityConflict(input.schoolName, branchName)) {
    throw schoolIdentityDuplicate(branchName);
  }

  const slug = await resolveSlug(input.schoolName, input.slug);
  const verifiedAt = new Date();

  const result = await db
    .transaction(async (tx) => {
      const school = await createSchool(tx, {
        name: input.schoolName.trim(),
        branchName,
        slug,
        email,
        timezone: input.timezone?.trim() || DEFAULT_SCHOOL_TIMEZONE,
        addressLine1: input.addressLine1.trim(),
        addressLine2: input.addressLine2?.trim() || null,
        city: input.city.trim(),
        district: input.district.trim(),
        block: input.block.trim(),
        state: input.state.trim(),
        postalCode: input.postalCode.trim(),
        country: input.country?.trim() || 'India',
      });

      const user = await repo.insertUser(tx, {
        schoolId: school.id,
        role: 'SCHOOL_ADMIN',
        email,
        googleId: ticket.method === 'GOOGLE' ? (ticket.googleId ?? null) : null,
        fullName: input.adminFullName.trim(),
        phone: input.phone?.trim() || null,
        status: 'ACTIVE',
        emailVerifiedAt: verifiedAt,
      });

      await seedSchoolDefaults(tx, { schoolId: school.id, createdBy: user.id });
      const session = await issueSession(
        tx,
        { schoolId: school.id, userId: user.id, deviceId },
        meta,
      );

      return { school, user, session };
    })
    .catch((error: unknown) => {
      // The pre-check above is racy by nature; the partial unique indexes are
      // the source of truth and should still surface as a duplicate.
      if (isSchoolIdentityIndex(uniqueViolationConstraint(error))) {
        throw schoolIdentityDuplicate(branchName);
      }
      throw error;
    });

  const response = {
    ...result.session,
    user: userSummary(result.user),
    school: schoolSummary(result.school),
    emailVerified: true,
  };

  // The transaction is committed: a mail-relay failure must not roll back a
  // school that has already been created.
  queueMail({
    to: email,
    ...schoolAdminWelcomeEmail({
      adminName: result.user.fullName,
      schoolName: result.school.name,
      loginUrl: `${primaryAppOrigin}/auth/login`,
      dashboardUrl: `${primaryAppOrigin}/schooladmin`,
    }),
  });

  return response;
}

export async function startLoginEmailOtp(
  email: string,
  role?: 'SCHOOL_ADMIN' | 'TEACHER',
): Promise<{
  sent: true;
  email: string;
  challengeToken: string;
  expiresInSeconds: number;
  devCode?: string;
}> {
  const normalizedEmail = email.trim().toLowerCase();
  const found = await repo.findUserByEmail(normalizedEmail);

  if (!found) {
    throw notFound(unregisteredAccountMessage(role, 'EMAIL'));
  }

  const { user, school } = found;

  assertAccountNotLocked(user);

  if (user.status !== 'ACTIVE' || school.status !== 'ACTIVE') {
    throw invalidCredentials('This account or school is not active. Please contact administrator.');
  }

  if (role && user.role !== role) {
    throw invalidCredentials(roleMismatchMessage(user.role, 'sign in'));
  }

  const code = generateOtpCode(6);
  const codeHash = hmacSha256Hex(env.JWT_SECRET, `${normalizedEmail}:${code}`);
  const challengeToken = await signLoginEmailChallenge({ email: normalizedEmail, codeHash, role });

  queueMail({
    to: normalizedEmail,
    ...loginOtpEmail(code, `${primaryAppOrigin}/auth/login`),
  });

  return {
    sent: true as const,
    email: normalizedEmail,
    challengeToken,
    expiresInSeconds: LOGIN_EMAIL_CHALLENGE_TTL_SECONDS,
    ...(env.NODE_ENV !== 'production' ? { devCode: code } : {}),
  };
}

export async function verifyLoginEmailOtp(
  input: {
    challengeToken: string;
    code: string;
    role?: 'SCHOOL_ADMIN' | 'TEACHER';
    deviceId?: string;
  },
  meta: RequestMeta,
) {
  const challenge = await readLoginEmailChallenge(input.challengeToken);
  const effectiveRole = input.role || challenge.role;
  const found = await repo.findUserByEmail(challenge.email);
  if (!found) {
    throw invalidCredentials(unregisteredAccountMessage(effectiveRole, 'EMAIL'));
  }

  const { user, school } = found;
  assertAccountNotLocked(user);

  const expectedHash = hmacSha256Hex(env.JWT_SECRET, `${challenge.email}:${input.code.trim()}`);
  if (!safeEqualHex(expectedHash, challenge.codeHash)) {
    // A wrong code is a real sign-in failure: count it against this account.
    if (await registerFailedLogin(user.id)) throw accountLocked();
    throw validationError('The 6-digit verification code is incorrect. Please check and try again.', [
      { path: 'code', message: 'Incorrect verification code.' },
    ]);
  }

  if (user.status !== 'ACTIVE' || school.status !== 'ACTIVE') {
    throw invalidCredentials();
  }

  if (effectiveRole && user.role !== effectiveRole) {
    if (await registerFailedLogin(user.id)) throw accountLocked();
    throw invalidCredentials(roleMismatchMessage(user.role, 'sign in'));
  }

  const session = await db.transaction(async (tx) => {
    await repo.recordSuccessfulLogin(tx, user.id);
    if (user.emailVerifiedAt === null) {
      await repo.markEmailVerified(tx, user.id);
    }
    const issued = await issueSession(
      tx,
      {
        schoolId: user.schoolId,
        userId: user.id,
        deviceId: input.deviceId ?? 'web',
      },
      meta,
    );

    return issued;
  });

  return {
    ...session,
    user: userSummary(user),
    school: schoolSummary(school),
    emailVerified: true,
  };
}

export async function loginWithGoogle(
  input: {
    idToken: string;
    nonce: string;
    role?: 'SCHOOL_ADMIN' | 'TEACHER';
    deviceId?: string;
  },
  meta: RequestMeta,
  cookieNonce: string | undefined,
) {
  const profile = await verifyGoogleIdToken(input.idToken, input.nonce, cookieNonce);

  let found = profile.googleId ? await repo.findUserByGoogleId(profile.googleId) : null;
  if (!found) {
    found = await repo.findUserByEmail(profile.email);
  }

  if (!found) {
    throw notFound(unregisteredAccountMessage(input.role, 'GOOGLE'));
  }

  const { user, school } = found;

  assertAccountNotLocked(user);

  if (user.status !== 'ACTIVE' || school.status !== 'ACTIVE') {
    if (await registerFailedLogin(user.id)) throw accountLocked();
    throw invalidCredentials();
  }

  if (input.role && user.role !== input.role) {
    if (await registerFailedLogin(user.id)) throw accountLocked();
    throw invalidCredentials(roleMismatchMessage(user.role, 'continue'));
  }

  const session = await db.transaction(async (tx) => {
    await repo.recordSuccessfulLogin(tx, user.id);
    if (profile.googleId && user.googleId !== profile.googleId) {
      await repo.updateUserGoogleId(tx, user.id, profile.googleId);
    }
    if (user.emailVerifiedAt === null) {
      await repo.markEmailVerified(tx, user.id);
    }
    const issued = await issueSession(
      tx,
      {
        schoolId: user.schoolId,
        userId: user.id,
        deviceId: input.deviceId ?? 'web',
      },
      meta,
    );

    return issued;
  });

  return {
    ...session,
    user: userSummary(user),
    school: schoolSummary(school),
    emailVerified: true,
  };
}

export async function refresh(
  refreshToken: string | undefined,
  csrfToken: string | undefined,
  meta: RequestMeta,
  deviceId?: string,
  // Only the dedicated bootstrap route may omit the in-memory CSRF header:
  // after a page reload the client has no CSRF token yet. That route still
  // requires the SameSite=Strict refresh cookie and a trusted Origin.
  options: { skipCsrf?: boolean; includeProfile?: boolean } = {},
) {
  if (!refreshToken) throw sessionRevoked('Your session has ended. Please sign in again.');
  const tokenHash = sha256Hex(refreshToken);

  // Errors are returned from the transaction and thrown afterwards so that
  // security revocations (device mismatch, reuse, inactive account) commit
  // instead of being rolled back by a throw inside the transaction callback.
  const outcome = await db.transaction(
    async (tx): Promise<IssuedSession | AppError> => {
      const session = await repo.findSessionByRefreshHash(tx, tokenHash, true);

      if (!session) {
        return sessionRevoked('Your session has ended. Please sign in again.');
      }

      // Rotation now overwrites the token hash on the same row, so a replayed
      // (already rotated) token no longer resolves to a session at all. A row
      // that still resolves here is one that was explicitly revoked.
      if (session.revokedAt !== null) {
        await repo.revokeSessionFamily(tx, session.familyId, 'REUSE_DETECTED', new Date());

        return sessionRevoked('Your session has ended. Please sign in again.');
      }

      if (isExpired(session.expiresAt)) {
        return sessionRevoked('Your session has expired. Please sign in again.');
      }

      if (!options.skipCsrf && !verifyCsrfToken(session.id, session.csrfTokenHash, csrfToken)) {
        return csrfInvalid();
      }

      if (
        session.deviceId &&
        session.deviceId !== 'web' &&
        deviceId &&
        session.deviceId !== deviceId
      ) {
        // The stored browser identity no longer matches this client (cleared site
        // data, different browser/profile, etc.). Retire the old row so it stops
        // appearing as an active device on the devices page.
        await repo.revokeSessionFamily(tx, session.familyId, 'DEVICE_MISMATCH');

        return sessionRevoked('Device verification mismatch. Please sign in again.');
      }

      const found = await repo.findUserById(session.userId);
      if (!found || found.user.status !== 'ACTIVE' || found.school.status !== 'ACTIVE') {
        await repo.revokeSessionFamily(tx, session.familyId, 'ACCOUNT_INACTIVE');
        return sessionRevoked('Your session has ended. Please sign in again.');
      }

      const issued = await issueSession(
        tx,
        {
          schoolId: session.schoolId,
          userId: session.userId,
          familyId: session.familyId,
          deviceId: session.deviceId,
          sessionId: session.id,
          mode: 'refresh',
        },
        meta,
      );

      if (options.includeProfile) {
        const activeYear = await repo.findActiveAcademicYear(session.schoolId);
        issued.profile = profilePayload(found, activeYear, found.user.role);
      }

      return issued;
    },
  );

  if (outcome instanceof AppError) {
    // Error paths above may have revoked the session family or detected a
    // mismatch; drop any warm auth entries so the next request re-validates.
    clearAuthCache();
    throw outcome;
  }
  return outcome;
}

export async function logout(
  auth: AuthContext,
  refreshToken: string | undefined,
  csrfToken: string | undefined,
  meta: RequestMeta,
): Promise<void> {
  await db.transaction(async (tx) => {
    let familyId: string | null = null;

    if (refreshToken) {
      const session = await repo.findSessionByRefreshHash(tx, sha256Hex(refreshToken), true);
      if (session && session.userId === auth.user.id) {
        if (!verifyCsrfToken(session.id, session.csrfTokenHash, csrfToken)) {
          throw csrfInvalid();
        }
        familyId = session.familyId;
      }
    }

    if (!familyId) {
      const current = await repo.findUserSession(auth.user.id, auth.sessionId);
      if (current) {
        if (!verifyCsrfToken(current.id, current.csrfTokenHash, csrfToken)) {
          throw csrfInvalid();
        }
        familyId = current.familyId;
      }
    }

    if (familyId) {
      await repo.revokeSessionFamily(tx, familyId, 'LOGOUT');
    }


  });
  invalidateUserAuth(auth.user.id);
}

export async function me(auth: AuthContext) {
  // The request-level auth context deliberately omits profile images, so load
  // the full pair here for the one endpoint that returns the profile payload.
  const [activeYear, full] = await Promise.all([
    repo.findActiveAcademicYear(auth.school.id),
    repo.findUserById(auth.user.id),
  ]);
  return profilePayload(full ?? { user: auth.user, school: auth.school }, activeYear, auth.user.role);
}

interface PreparedProfileImage {
  url: string | null;
  publicId: string | null;
  /** Set only when a new remote asset was written and should be cleaned up on failure. */
  uploadedPublicId: string | null;
}

async function prepareProfileImage(
  incoming: string | null | undefined,
  current: { url: string | null; publicId: string | null },
  upload: (dataUrl: string) => Promise<{ url: string; publicId: string }>,
): Promise<PreparedProfileImage | null> {
  if (incoming === undefined || incoming === current.url) return null;
  if (incoming === null) {
    return { url: null, publicId: null, uploadedPublicId: null };
  }
  if (!incoming.startsWith('data:image/')) {
    throw validationError('Upload a new image or remove the saved one.');
  }

  const asset = await upload(incoming);
  return {
    url: asset.url,
    publicId: asset.publicId,
    // A deterministic public id overwrites the old asset in place, so there is
    // nothing extra to clean up when the id did not change.
    uploadedPublicId: asset.publicId === current.publicId ? null : asset.publicId,
  };
}

export async function updateProfile(
  auth: AuthContext,
  patch: {
    fullName?: string;
    phone?: string | null;
    designation?: string | null;
    qualification?: string | null;
    address?: string | null;
    photoDataUrl?: string | null;
    signatureDataUrl?: string | null;
  },
  meta: RequestMeta,
) {
  const existing = await repo.findUserById(auth.user.id);
  if (!existing) throw notFound('Account not found.');

  const values: Parameters<typeof repo.updateUserProfile>[2] = {};
  if (patch.fullName !== undefined) values.fullName = patch.fullName;
  if (patch.phone !== undefined) values.phone = patch.phone;
  if (patch.designation !== undefined) values.designation = patch.designation;
  if (patch.qualification !== undefined) values.qualification = patch.qualification;
  if (patch.address !== undefined) values.address = patch.address;

  const uploadedPublicIds: string[] = [];
  const obsoletePublicIds: string[] = [];
  let updated: Awaited<ReturnType<typeof repo.updateUserProfile>>;

  try {
    const photo = await prepareProfileImage(
      patch.photoDataUrl,
      { url: existing.user.photoDataUrl, publicId: existing.user.photoPublicId },
      (dataUrl) =>
        uploadUserImageToCloudinary(dataUrl, auth.school.id, auth.user.id, 'photo'),
    );
    if (photo) {
      values.photoDataUrl = photo.url;
      values.photoPublicId = photo.publicId;
      if (photo.uploadedPublicId) uploadedPublicIds.push(photo.uploadedPublicId);
      if (
        existing.user.photoPublicId &&
        existing.user.photoPublicId !== photo.publicId
      ) {
        obsoletePublicIds.push(existing.user.photoPublicId);
      }
    }

    const signature = await prepareProfileImage(
      patch.signatureDataUrl,
      { url: existing.user.signatureDataUrl, publicId: existing.user.signaturePublicId },
      (dataUrl) =>
        uploadUserImageToCloudinary(dataUrl, auth.school.id, auth.user.id, 'signature'),
    );
    if (signature) {
      values.signatureDataUrl = signature.url;
      values.signaturePublicId = signature.publicId;
      if (signature.uploadedPublicId) uploadedPublicIds.push(signature.uploadedPublicId);
      if (
        existing.user.signaturePublicId &&
        existing.user.signaturePublicId !== signature.publicId
      ) {
        obsoletePublicIds.push(existing.user.signaturePublicId);
      }
    }

    if (Object.keys(values).length === 0) return userSummary(existing.user);

    updated = await repo.updateUserProfile(db, auth.user.id, values);
  } catch (error) {
    await Promise.all(uploadedPublicIds.map((publicId) => deleteImageFromCloudinary(publicId)));
    throw error;
  }

  await Promise.all(obsoletePublicIds.map((publicId) => deleteImageFromCloudinary(publicId)));
  return userSummary(updated);
}

export async function verifyEmail(token: string, meta: RequestMeta) {
  const tokenHash = sha256Hex(token);
  await db.transaction(async (tx) => {
    const record = await repo.findAuthTokenForUpdate(tx, tokenHash, 'EMAIL_VERIFICATION');
    if (!record) {
      throw validationError('This verification link is invalid or has expired.');
    }
    await repo.markAuthTokenConsumed(tx, record.id);
    await repo.markEmailVerified(tx, record.userId);

  });
  return { emailVerified: true as const };
}

export async function resendVerification(email: string, meta: RequestMeta): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const found = await repo.findUserByEmail(normalized);
  if (!found || found.user.emailVerifiedAt !== null || found.user.status !== 'ACTIVE') return;

  const recent = await repo.countRecentTokens(
    found.user.id,
    'EMAIL_VERIFICATION',
    addMinutes(new Date(), -60),
  );
  if (recent >= 3) return;

  const verification = generateOpaqueToken();
  await db.transaction(async (tx) => {
    await repo.invalidateAuthTokens(tx, found.user.id, 'EMAIL_VERIFICATION');
    await repo.insertAuthToken(tx, {
      schoolId: found.user.schoolId,
      userId: found.user.id,
      purpose: 'EMAIL_VERIFICATION',
      tokenHash: verification.hash,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
      createdIpHash: meta.ipHash,
    });

  });

  const link = `${primaryAppOrigin}/verify-email?token=${verification.token}`;
  queueMail({ to: found.user.email, ...verificationEmail(link), sensitiveLink: link });
}

export async function listSessions(auth: AuthContext) {
  const sessions = await repo.listUserSessions(auth.user.id);
  return sessions.map((session) => ({
    id: session.id,
    createdAt: session.createdAt.toISOString(),
    lastUsedAt: session.lastUsedAt ? session.lastUsedAt.toISOString() : null,
    ipHashPrefix: session.ipHash ? session.ipHash.slice(0, 10) : null,
    userAgent: session.userAgent,
    current: session.id === auth.sessionId,
  }));
}

export async function revokeSession(
  auth: AuthContext,
  sessionId: string,
  meta: RequestMeta,
): Promise<void> {
  const session = await repo.findUserSession(auth.user.id, sessionId);
  if (!session) throw notFound('Session not found.');

  await db.transaction(async (tx) => {
    await repo.revokeSession(tx, session.id, 'USER_REVOKED');

  });
  invalidateAuthSession(session.id);
}

export async function revokeSessions(
  auth: AuthContext,
  scope: 'OTHERS' | 'ALL',
  meta: RequestMeta,
): Promise<void> {
  await db.transaction(async (tx) => {
    const count =
      scope === 'ALL'
        ? await repo.revokeUserSessions(tx, auth.user.id, 'USER_REVOKED_ALL')
        : await repo.revokeUserSessions(tx, auth.user.id, 'USER_REVOKED_OTHERS', auth.sessionId);


  });
  invalidateUserAuth(auth.user.id);
}
