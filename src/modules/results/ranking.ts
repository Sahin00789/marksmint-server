import { roundScaled } from './result.calculator.js';

interface RankableStudent {
  result: { percentage: number };
  rollNumber?: string | null;
  studentId?: string;
  rank: number | null;
  rankTied: boolean;
}

function compareRollNumber(a: string | null | undefined, b: string | null | undefined): number {
  const left = (a ?? '').trim();
  const right = (b ?? '').trim();
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Unique ranking for a class snapshot.
 *
 * Ranking key: overall percentage rounded HALF_UP to two decimals (desc),
 * then roll number ascending (numeric-aware). Every calculated student is
 * ranked (PASS and FAIL alike) and no two students share a rank. Ranks are
 * stored on the immutable snapshot and never derived from live marks at read
 * time.
 */
export function assignPercentageRanks<T extends RankableStudent>(students: T[]): void {
  const ordered = students
    .map((student) => ({
      student,
      percentage: roundScaled(student.result.percentage, 'HALF_UP', 2),
    }))
    .sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      const byRoll = compareRollNumber(a.student.rollNumber, b.student.rollNumber);
      if (byRoll !== 0) return byRoll;
      return String(a.student.studentId ?? '').localeCompare(String(b.student.studentId ?? ''));
    });

  ordered.forEach((entry, index) => {
    entry.student.rank = index + 1;
    entry.student.rankTied = false;
  });
}
