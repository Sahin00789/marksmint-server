import { describe, expect, it } from 'vitest';
import { chromeScale, densityScale, layoutScale } from '../../src/modules/results/result-pdf-density.js';

describe('result PDF density', () => {
  it('gives sparser sheets a higher density tier', () => {
    expect(densityScale(2)).toBeGreaterThan(densityScale(6));
    expect(densityScale(6)).toBeGreaterThan(densityScale(12));
    expect(densityScale(20)).toBe(1);
  });

  it('keeps type sizes close to base', () => {
    expect(chromeScale(densityScale(0))).toBeLessThanOrEqual(1.08);
    expect(chromeScale(1)).toBe(1);
  });

  it('grows layout spacing for short tables without exceeding the cap', () => {
    expect(layoutScale(1.32, 2, 8)).toBeGreaterThan(layoutScale(1.32, 7, 8));
    expect(layoutScale(1.32, 0, 8)).toBeLessThanOrEqual(1.6);
    expect(layoutScale(1, 8, 8)).toBe(1);
  });
});
