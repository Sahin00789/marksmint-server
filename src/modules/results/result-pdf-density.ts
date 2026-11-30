/**
 * Density rules for the server-generated public result PDF.
 *
 * Mirrors `client/src/services/pdf/print-density.ts`; the server bundle cannot
 * import browser code, so the tiers are deliberately kept identical here.
 */

export function densityScale(units: number): number {
  const value = Math.max(0, Math.floor(units));
  if (value <= 3) return 1.32;
  if (value <= 5) return 1.25;
  if (value <= 7) return 1.18;
  if (value <= 10) return 1.11;
  if (value <= 14) return 1.05;
  return 1;
}

/** Keep type sizes close to base; readability comes from layout, not scale. */
export function chromeScale(scale: number): number {
  if (scale <= 1) return 1;
  return 1 + Math.min(0.08, (scale - 1) * 0.25);
}

/** Taller subject rows for short lists, bounded so the sheet stays on one page. */
export function layoutScale(scale: number, rowCount: number, maxRows: number): number {
  const spare = Math.max(0, maxRows - Math.max(0, rowCount)) / Math.max(1, maxRows);
  return 1 + Math.min(0.6, (scale - 1) * 0.45 + spare * 0.45);
}
