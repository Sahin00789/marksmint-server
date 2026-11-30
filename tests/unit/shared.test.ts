import { describe, expect, it } from 'vitest';
import {
  generateCsrfToken,
  generateOpaqueToken,
  hashPassword,
  randomCode,
  safeEqualHex,
  sha256Hex,
  verifyPassword,
} from '../../src/shared/crypto.js';
import { isValidSlug, slugify, uniqueSlug } from '../../src/shared/slug.js';

describe('Crypto utilities', () => {
  it('hashes and verifies secrets with Argon2id (result access PIN)', async () => {
    const secret = 'StrongSecret123!';
    const hashed = await hashPassword(secret);
    expect(hashed).toBeDefined();
    expect(hashed).not.toBe(secret);

    const valid = await verifyPassword(hashed, secret);
    expect(valid).toBe(true);

    const invalid = await verifyPassword(hashed, 'WrongSecret');
    expect(invalid).toBe(false);
  });

  it('generates opaque and CSRF tokens with matching sha256 hash', () => {
    const opaque = generateOpaqueToken();
    expect(opaque.token).toHaveLength(43); // 32 bytes base64url is 43 chars
    expect(opaque.hash).toBe(sha256Hex(opaque.token));

    const csrf = generateCsrfToken();
    expect(csrf.token).toBeDefined();
    expect(csrf.hash).toBe(sha256Hex(csrf.token));
  });

  it('safely compares hex strings in constant time', () => {
    const hex1 = sha256Hex('token-abc');
    const hex2 = sha256Hex('token-abc');
    const hex3 = sha256Hex('token-xyz');

    expect(safeEqualHex(hex1, hex2)).toBe(true);
    expect(safeEqualHex(hex1, hex3)).toBe(false);
    expect(safeEqualHex('', '')).toBe(false);
  });

  it('generates random codes of specified length', () => {
    const code1 = randomCode(8);
    const code2 = randomCode(12);
    expect(code1).toHaveLength(8);
    expect(code2).toHaveLength(12);
    expect(/^[A-HJ-NP-Z2-9]+$/.test(code1)).toBe(true);
  });
});

describe('Slug utilities', () => {
  it('slugifies school names into valid URL slugs', () => {
    expect(slugify('St. Mary High School!')).toBe('st-mary-high-school');
    expect(slugify('Delhi Public School -- Branch #4')).toBe('delhi-public-school-branch-4');
  });

  it('validates slug format according to system rules', () => {
    expect(isValidSlug('greenwood-high')).toBe(true);
    expect(isValidSlug('ab')).toBe(false); // min 3
    expect(isValidSlug('-invalid-start')).toBe(false);
    expect(isValidSlug('invalid--double')).toBe(false);
  });

  it('generates unique slugs when conflicts occur', () => {
    const taken = new Set(['springdale', 'springdale-2']);
    expect(uniqueSlug('Springdale', taken)).toBe('springdale-3');
    expect(uniqueSlug('Greenwood', taken)).toBe('greenwood');
  });
});
