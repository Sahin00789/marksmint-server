import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../../config/env.js';
import { safeEqualString } from '../../shared/crypto.js';
import { validationError } from '../../shared/errors.js';

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  // Do not let a slow first fetch of Google's keys hold a sign-in request open.
  timeoutDuration: 5_000,
  cooldownDuration: 10_000,
  cacheMaxAge: 10 * 60_000,
});
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export interface GoogleProfile {
  email: string;
  name?: string;
  picture?: string;
  googleId: string;
}

/**
 * Verify the ID token that Sign In With Google returns directly to the browser.
 *
 * There is deliberately no authorization-code exchange here: MarksMint only
 * authenticates users (email / profile / openid) and never calls a Google API,
 * so the Sign In With Google authentication API is the correct tool. Keeping
 * verification on the server means any client that can present a token with
 * our client ID as audience can use the same endpoints.
 *
 * `nonce` is bound to an HttpOnly double-submit cookie issued by
 * GET /auth/google/nonce. That gives CSRF protection (the value cannot be read
 * by script) and, because the cookie is cleared after each attempt, replay
 * protection. Google also echoes the nonce into the signed ID token, so the
 * token is bound to this specific sign-in attempt.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  nonce: string,
  cookieNonce: string | undefined,
): Promise<GoogleProfile> {
  if (!env.GOOGLE_CLIENT_ID) {
    throw validationError('Google sign-in is not configured on this server.');
  }

  if (!nonce || !cookieNonce || !safeEqualString(nonce, cookieNonce)) {
    throw validationError(
      'Your Google sign-in session has expired or is invalid. Please try again.',
    );
  }

  let payload: Record<string, unknown>;
  let timedOut = false;
  try {
    let timer: NodeJS.Timeout | undefined;
    try {
      ({ payload } = await Promise.race([
        jwtVerify(idToken, GOOGLE_JWKS, {
          issuer: GOOGLE_ISSUERS,
          audience: env.GOOGLE_CLIENT_ID,
          algorithms: ['RS256'],
          clockTolerance: 5,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error('GOOGLE_VERIFICATION_TIMEOUT'));
          }, 8_000);
        }),
      ]));
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    throw validationError(
      timedOut
        ? 'Google sign-in is temporarily unavailable. Please try again.'
        : 'Google sign-in could not be verified. Please try again.',
    );
  }

  if (payload.nonce !== nonce) {
    throw validationError(
      'Google returned a sign-in token for an older attempt. Please try again.',
    );
  }
  if (typeof payload.sub !== 'string') {
    throw validationError('Google did not return a valid account identity.');
  }
  if (typeof payload.email !== 'string') {
    throw validationError('Your Google account has no email address.');
  }
  if (payload.email_verified !== true) {
    throw validationError('Your Google email address is not verified.');
  }

  return {
    googleId: payload.sub,
    email: payload.email.trim().toLowerCase(),
    ...(typeof payload.name === 'string' && payload.name.trim().length > 0
      ? { name: payload.name.trim() }
      : {}),
    ...(typeof payload.picture === 'string' ? { picture: payload.picture } : {}),
  };
}
