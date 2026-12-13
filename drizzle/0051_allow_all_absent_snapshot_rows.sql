-- A student who is absent (or exempt) in every subject has no aggregate
-- denominator. The calculator deliberately accepts that row with
-- total_obtained = 0 and total_full = 0 (see result.calculator.ts), but the
-- original check required total_full > 0, so publishing the whole exam failed
-- with a 23514 check violation. Keep the upper-bound guard and allow the zero
-- denominator.

ALTER TABLE "published_result_snapshots"
  DROP CONSTRAINT IF EXISTS "published_result_snapshots_totals";

ALTER TABLE "published_result_snapshots"
  ADD CONSTRAINT "published_result_snapshots_totals"
  CHECK (
    "total_obtained" >= 0
    AND "total_full" >= 0
    AND "total_obtained" <= "total_full"
  );
