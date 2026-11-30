import { roundScaled } from './result.calculator.js';

interface RankableStudent {
  result: { percentage: number };
  rank: number | null;
  rankTied: boolean;
}

/**
 * Competition ranking for a class snapshot.
 *
 * The only ranking key is the overall percentage, rounded HALF_UP to two
 * decimals. Every calculated student is ranked (PASS and FAIL alike); equal
 * percentages share a rank (1, 2, 2, 4) and are flagged as tied. Callers keep
 * their own display order (roll number), so ranking never depends on totals or
 * roster order. Ranks are stored on the immutable snapshot and never derived
 * from live marks at read time.
 */
export function assignPercentageRanks<T extends RankableStudent>(students: T[]): void {
  const ordered = students
    .map((student) => ({
      student,
      percentage: roundScaled(student.result.percentage, 'HALF_UP', 2),
    }))
    .sort((a, b) => b.percentage - a.percentage);

  const counts = new Map<number, number>();
  for (const entry of ordered) {
    counts.set(entry.percentage, (counts.get(entry.percentage) ?? 0) + 1);
  }
  ordered.forEach((entry, index) => {
    const previous = index > 0 ? ordered[index - 1]! : null;
    entry.student.rank =
      previous && previous.percentage === entry.percentage ? previous.student.rank : index + 1;
    entry.student.rankTied = (counts.get(entry.percentage) ?? 0) > 1;
  });
}
