import { describe, expect, it } from 'vitest';
import { assignPercentageRanks } from '../../src/modules/results/ranking.js';

interface Row {
  studentId: string;
  result: { percentage: number; resultStatus?: 'PASS' | 'FAIL' };
  rank: number | null;
  rankTied: boolean;
}

const row = (studentId: string, percentage: number, resultStatus: 'PASS' | 'FAIL' = 'PASS'): Row => ({
  studentId,
  result: { percentage, resultStatus },
  rank: null,
  rankTied: false,
});

const ranks = (rows: Row[]) =>
  rows.map(({ studentId, rank, rankTied }) => ({ studentId, rank, rankTied }));

describe('assignPercentageRanks', () => {
  it('ranks every student, including FAIL, by the two-decimal overall percentage', () => {
    const rows = [
      row('a', 80.004),
      row('b', 80.004),
      row('c', 79.995),
      row('d', 30, 'FAIL'),
    ];
    assignPercentageRanks(rows);
    expect(ranks(rows)).toEqual([
      { studentId: 'a', rank: 1, rankTied: true },
      { studentId: 'b', rank: 1, rankTied: true },
      { studentId: 'c', rank: 1, rankTied: true },
      { studentId: 'd', rank: 4, rankTied: false },
    ]);
  });

  it('uses competition ranks with no total or roll-number tie breaker', () => {
    const rows = [row('z', 90), row('y', 90), row('x', 90), row('w', 89.99)];
    assignPercentageRanks(rows);
    expect(ranks(rows)).toEqual([
      { studentId: 'z', rank: 1, rankTied: true },
      { studentId: 'y', rank: 1, rankTied: true },
      { studentId: 'x', rank: 1, rankTied: true },
      { studentId: 'w', rank: 4, rankTied: false },
    ]);
  });

  it('treats percentages that differ only beyond two decimals as a tie', () => {
    const rows = [row('a', 75.001), row('b', 75.004), row('c', 75.005)];
    assignPercentageRanks(rows);
    expect(ranks(rows)).toEqual([
      { studentId: 'a', rank: 2, rankTied: true },
      { studentId: 'b', rank: 2, rankTied: true },
      { studentId: 'c', rank: 1, rankTied: false },
    ]);
  });
});
