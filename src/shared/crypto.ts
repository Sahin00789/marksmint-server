import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { argon2id, hash, verify, type HashOptions } from 'argon2';
import { env } from '../config/env.js';

const ARGON2_OPTIONS: HashOptions = {
  type: argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(digest: string | null, plain: string): Promise<boolean> {
  if (!digest) return false;
  try {
    return await verify(digest, plain);
  } catch {
    return false;
  }
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Keyed digest for values that must not be brute-forced offline (e.g. OTPs). */
export function hmacSha256Hex(key: string, input: string): string {
  return createHmac('sha256', key).update(input).digest('hex');
}

export interface OpaqueToken {
  token: string;
  hash: string;
}

/** Random 32-byte URL-safe token plus its SHA-256 hash for storage. */
export function generateOpaqueToken(): OpaqueToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

export function generateCsrfToken(): OpaqueToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

/** Numeric one-time code, zero-padded to the requested length. */
export function generateOtpCode(length = 6): string {
  return randomInt(0, 10 ** length)
    .toString()
    .padStart(length, '0');
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Constant-time comparison for arbitrary strings (e.g. a CSRF nonce). */
export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

/** One-way IP hash with a server pepper. Raw IPs are never stored. */
export function hashIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  return createHmac('sha256', env.IP_HASH_PEPPER).update(ip).digest('hex');
}

/** Short random code (nanoid-free) for human-facing references. */
export function randomCode(length = 10): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}
