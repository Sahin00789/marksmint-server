import type { z } from 'zod';
import type { examResultRulesSchema } from './result.policy.js';

export type ExamResultPolicy = z.infer<typeof examResultRulesSchema>;

export type ComponentEvaluationType =
  | 'THEORY'
  | 'PRACTICAL'
  | 'INTERNAL'
  | 'TOTAL'
  | 'OTHER'
  | 'WRITTEN'
  | 'ORAL';

export interface CalculationComponentInput {
  id: string;
  name: string;
  type: ComponentEvaluationType;
  maxMarks: number;
  obtained: number | null;
}

export interface CalculationSubjectInput {
  subjectId: string;
  name: string;
  isOptional: boolean;
  /** Optional subjects only: include marks in the aggregate / overall percentage. */
  countInAggregate?: boolean;
  displayOrder: number;
  /** Full marks are derived from the component maxima, never supplied here. */
  components: CalculationComponentInput[];
  status: 'PRESENT' | 'ABSENT' | 'EXEMPTED' | 'NOT_ENTERED';
}

export interface GradingBandInput {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  gradePoint: number | null;
  isPass: boolean;
  sortOrder: number;
}

export interface CalculationInput {
  subjects: CalculationSubjectInput[];
  gradingBands: GradingBandInput[];
  /** Optional per-subject scheme; overall grade still uses `gradingBands`. */
  gradingBandsBySubject?: Record<string, GradingBandInput[]>;
  policy: ExamResultPolicy;
  decimals?: 0 | 1 | 2;
}

export interface CalculationSubjectEvaluation {
  type: ComponentEvaluationType;
  fullMarks: number;
  obtained: number | null;
}

export interface CalculationSubjectOutput {
  subjectId: string;
  name: string;
  fullMarks: number;
  obtained: number | null;
  percentage: number | null;
  grade: string | null;
  gradePoint: number | null;
  outcome: 'PASS' | 'FAIL' | 'ABSENT' | 'EXEMPT';
  includedInAggregate: boolean;
  isOptional: boolean;
  /** Grouped by evaluation type so documents never have to re-derive it. */
  evaluations: CalculationSubjectEvaluation[];
  components: Array<{
    id: string;
    name: string;
    type: ComponentEvaluationType;
    maxMarks: number;
    obtained: number | null;
  }>;
}

export interface CalculationResultOutput {
  subjects: CalculationSubjectOutput[];
  totalFull: number;
  totalObtained: number;
  percentage: number;
  percentageRaw: number;
  grade: string | null;
  gradePoint: number | null;
  resultStatus: 'PASS' | 'FAIL';
  includedSubjects: number;
  absentSubjects: number;
  exemptedSubjects: number;
  policyVersion: number;
}

export class CalculationError extends Error {
  constructor(
    public readonly code: 'INCOMPLETE' | 'CONFIG_INVALID',
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CalculationError';
  }
}

/**
 * Pure integer-scaled rounding helper.
 * Supports HALF_UP, HALF_EVEN, FLOOR, CEIL to specified decimals (0, 1, 2).
 */
export function roundScaled(
  value: number,
  mode: 'HALF_UP' | 'HALF_EVEN' | 'FLOOR' | 'CEIL',
  decimals: 0 | 1 | 2,
): number {
  const factor = 10 ** decimals;
  // Scale value to shift decimal point
  const scaled = value * factor;
  const intPart = Math.floor(scaled);
  const diff = Number((scaled - intPart).toFixed(8));

  let roundedInt: number;
  if (mode === 'FLOOR') {
    roundedInt = Math.floor(scaled);
  } else if (mode === 'CEIL') {
    roundedInt = Math.ceil(scaled);
  } else if (mode === 'HALF_UP') {
    if (diff >= 0.5) {
      roundedInt = intPart + 1;
    } else {
      roundedInt = intPart;
    }
  } else {
    // HALF_EVEN (banker's rounding)
    if (diff > 0.5) {
      roundedInt = intPart + 1;
    } else if (diff < 0.5) {
      roundedInt = intPart;
    } else {
      roundedInt = intPart % 2 === 0 ? intPart : intPart + 1;
    }
  }

  return roundedInt / factor;
}

/** Subject full marks are the sum of its evaluation-level component maxima. */
export function componentFullMarks(components: CalculationComponentInput[]): number {
  return components.reduce((sum, component) => sum + Math.round(component.maxMarks * 100), 0) / 100;
}

/**
 * Pure deterministic exam result calculator.
 * Strictly adheres to 02_ARCHITECTURE.md §8.1-8.2 invariants.
 */
export function calculateExamResult(input: CalculationInput): CalculationResultOutput {
  const { subjects, gradingBands, policy } = input;
  const rounding = policy.rounding;

  // 1. Validate inputs
  const notEntered: string[] = [];
  for (const s of subjects) {
    if (s.status === 'NOT_ENTERED') {
      notEntered.push(s.subjectId);
    }
    if (s.components.length === 0) {
      throw new CalculationError('CONFIG_INVALID', `Subject ${s.name} has no evaluation components.`);
    }
    if (componentFullMarks(s.components) <= 0) {
      throw new CalculationError('CONFIG_INVALID', `Subject ${s.name} fullMarks must be > 0.`);
    }
  }

  if (notEntered.length > 0) {
    throw new CalculationError('INCOMPLETE', 'Missing marks entries for eligible subjects.', {
      subjectIds: notEntered,
    });
  }

  // 2. Resolve subjects
  const resolvedSubjects: Array<{
    input: CalculationSubjectInput;
    obtainedHundredths: number | null;
    rawPercentage: number | null;
    roundedPercentage: number | null;
    outcome: 'PASS' | 'FAIL' | 'ABSENT' | 'EXEMPT';
    grade: string | null;
    gradePoint: number | null;
  }> = [];

  for (const s of subjects) {
    if (s.status === 'NOT_ENTERED') {
      throw new CalculationError('INCOMPLETE', `Subject ${s.name} is NOT_ENTERED`);
    }

    if (s.status === 'EXEMPTED') {
      resolvedSubjects.push({
        input: s,
        obtainedHundredths: null,
        rawPercentage: null,
        roundedPercentage: null,
        outcome: 'EXEMPT',
        grade: null,
        gradePoint: null,
      });
      continue;
    }

    if (s.status === 'ABSENT') {
      resolvedSubjects.push({
        input: s,
        obtainedHundredths: policy.absent.includeInAggregate ? 0 : null,
        rawPercentage: null,
        roundedPercentage: null,
        outcome: 'ABSENT',
        grade: null,
        gradePoint: null,
      });
      continue;
    }

    // PRESENT: Check all components present and within bounds
    const missingComponents: Array<{ id: string; name: string }> = [];
    for (const c of s.components) {
      if (c.obtained === null || c.obtained === undefined) {
        missingComponents.push({ id: c.id, name: c.name });
        continue;
      }
      if (c.obtained < 0 || c.obtained > c.maxMarks) {
        throw new CalculationError(
          'CONFIG_INVALID',
          `Component ${c.name} marks (${c.obtained}) out of bounds [0, ${c.maxMarks}].`,
        );
      }
    }
    if (missingComponents.length > 0) {
      throw new CalculationError(
        'INCOMPLETE',
        `Missing component marks for ${missingComponents.map((component) => component.name).join(', ')} in subject ${s.name}.`,
        {
          subjectIds: [s.subjectId],
          componentIds: missingComponents.map((component) => component.id),
        },
      );
    }
    let obtainedHundredths = 0;
    for (const c of s.components) {
      obtainedHundredths += Math.round((c.obtained ?? 0) * 100);
    }

    const fullMarksHundredths = Math.round(componentFullMarks(s.components) * 100);
    const rawPercentage = (obtainedHundredths / fullMarksHundredths) * 100;
    const roundedPercentage = roundScaled(rawPercentage, rounding.mode, rounding.decimals);

    // Grade band lookup also decides pass/fail; the policy percentage is only
    // a fallback for schemes without a matching band.
    const subjectBands = input.gradingBandsBySubject?.[s.subjectId] ?? gradingBands;
    const { grade, gradePoint, isPass: bandIsPass } = findGradeBand(
      roundedPercentage,
      subjectBands,
    );
    const isPass = bandIsPass ?? roundedPercentage >= policy.subjectPass.minPercentage;

    resolvedSubjects.push({
      input: s,
      obtainedHundredths,
      rawPercentage,
      roundedPercentage,
      outcome: isPass ? 'PASS' : 'FAIL',
      grade,
      gradePoint,
    });
  }

  // 3. Optional subjects selection.
  // The per-subject class-subject flag wins over the school-wide optional rule:
  // ON counts in the aggregate like a regular subject; OFF stays on the
  // marksheet but is excluded from the grand total, percentage and pass rules.
  // Callers without the flag (older snapshots) keep the legacy policy behaviour.
  const legacyOptionals = resolvedSubjects.filter(
    (item) => item.input.isOptional && item.input.countInAggregate === undefined,
  );

  const selectedOptionalIds = new Set<string>();
  if (policy.optionalSubjects.mode === 'REGULAR') {
    for (const opt of legacyOptionals) {
      selectedOptionalIds.add(opt.input.subjectId);
    }
  } else if (policy.optionalSubjects.mode === 'BEST_OF_N') {
    const bestOfN = policy.optionalSubjects.bestOfN ?? 1;
    // Sort optionals by percentage desc, obtained desc, displayOrder asc
    const sorted = [...legacyOptionals].sort((a, b) => {
      const pctA = a.roundedPercentage ?? -1;
      const pctB = b.roundedPercentage ?? -1;
      if (pctB !== pctA) return pctB - pctA;

      const obtA = a.obtainedHundredths ?? -1;
      const obtB = b.obtainedHundredths ?? -1;
      if (obtB !== obtA) return obtB - obtA;

      return a.input.displayOrder - b.input.displayOrder;
    });

    for (let i = 0; i < Math.min(bestOfN, sorted.length); i += 1) {
      selectedOptionalIds.add(sorted[i]!.input.subjectId);
    }
  }
  // EXCLUDE_FROM_AGGREGATE: none selected for aggregate

  const countsInAggregate = (item: (typeof resolvedSubjects)[number]) => {
    if (!item.input.isOptional) return true;
    if (item.input.countInAggregate !== undefined) return item.input.countInAggregate;
    return selectedOptionalIds.has(item.input.subjectId);
  };

  // 4. Aggregate calculation
  let totalFullHundredths = 0;
  let totalObtainedHundredths = 0;
  let includedCount = 0;
  let absentCount = 0;
  let exemptedCount = 0;

  const subjectOutputs: CalculationSubjectOutput[] = [];

  const evaluationsFor = (
    components: CalculationComponentInput[],
  ): CalculationSubjectEvaluation[] => {
    const grouped = new Map<
      ComponentEvaluationType,
      { fullHundredths: number; obtainedHundredths: number; hasObtained: boolean }
    >();
    for (const component of components) {
      const current = grouped.get(component.type) ?? {
        fullHundredths: 0,
        obtainedHundredths: 0,
        hasObtained: false,
      };
      current.fullHundredths += Math.round(component.maxMarks * 100);
      if (component.obtained !== null && component.obtained !== undefined) {
        current.obtainedHundredths += Math.round(component.obtained * 100);
        current.hasObtained = true;
      }
      grouped.set(component.type, current);
    }
    return [...grouped.entries()].map(([type, value]) => ({
      type,
      fullMarks: value.fullHundredths / 100,
      obtained: value.hasObtained ? value.obtainedHundredths / 100 : null,
    }));
  };

  for (const item of resolvedSubjects) {
    const isOpt = item.input.isOptional;
    let includedInAggregate = countsInAggregate(item);

    if (item.outcome === 'EXEMPT') {
      exemptedCount += 1;
      if (policy.exempted.excludeFromAggregate) {
        includedInAggregate = false;
      }
    } else if (item.outcome === 'ABSENT') {
      absentCount += 1;
      if (!policy.absent.includeInAggregate) {
        includedInAggregate = false;
      }
    }

    const subjectFullMarks = componentFullMarks(item.input.components);
    if (includedInAggregate) {
      includedCount += 1;
      totalFullHundredths += Math.round(subjectFullMarks * 100);
      totalObtainedHundredths += item.obtainedHundredths ?? 0;
    }

    subjectOutputs.push({
      subjectId: item.input.subjectId,
      name: item.input.name,
      fullMarks: subjectFullMarks,
      obtained: item.obtainedHundredths !== null ? item.obtainedHundredths / 100 : null,
      percentage: item.roundedPercentage,
      grade: item.grade,
      gradePoint: item.gradePoint,
      outcome: item.outcome,
      includedInAggregate,
      isOptional: isOpt,
      evaluations: evaluationsFor(item.input.components),
      components: item.input.components.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        maxMarks: c.maxMarks,
        obtained: c.obtained,
      })),
    });
  }

  const hasOnlyAbsentOrExempt =
    resolvedSubjects.length > 0 &&
    resolvedSubjects.every((item) => item.outcome === 'ABSENT' || item.outcome === 'EXEMPT');

  if (includedCount < policy.minimumIncludedSubjects || totalFullHundredths === 0) {
    // A fully absent/exempted student has no missing marks; don't block publish.
    if (!hasOnlyAbsentOrExempt) {
      throw new CalculationError(
        'INCOMPLETE',
        `Included subjects (${includedCount}) is fewer than required minimum (${policy.minimumIncludedSubjects}).`,
      );
    }
  }

  const rawOverallPercentage =
    totalFullHundredths === 0 ? 0 : (totalObtainedHundredths / totalFullHundredths) * 100;
  const overallPercentage = roundScaled(rawOverallPercentage, rounding.mode, rounding.decimals);

  // 5. Overall Pass / Fail determination
  let overallPass = true;

  // Check absent failure rule
  if (policy.absent.failsOverall && absentCount > 0) {
    overallPass = false;
  }

  // Count passes for participating subjects
  let passCount = 0;
  let totalParticipating = 0;

  for (const item of resolvedSubjects) {
    const isOpt = item.input.isOptional;
    const participates = countsInAggregate(item);

    if (item.outcome === 'EXEMPT' && policy.exempted.ignoreForSubjectPass) {
      continue;
    }

    if (participates) {
      totalParticipating += 1;
      if (item.outcome === 'PASS') {
        passCount += 1;
      } else if (item.outcome === 'FAIL') {
        if (isOpt && !countsInAggregate(item) && !policy.optionalSubjects.failureAffectsOverall) {
          // Failure in optional does not fail overall
        } else if (policy.overallPass.mode === 'ALL_SUBJECTS' || policy.overallPass.mode === 'ALL_SUBJECTS_AND_PERCENTAGE') {
          overallPass = false;
        }
      }
    }
  }

  if (policy.overallPass.mode === 'MIN_SUBJECTS') {
    const minSub = policy.overallPass.minSubjects ?? 1;
    if (passCount < minSub) {
      overallPass = false;
    }
  } else if (policy.overallPass.mode === 'AGGREGATE_PERCENTAGE') {
    const aggPct = policy.overallPass.aggregatePercentage ?? 33;
    if (overallPercentage < aggPct) {
      overallPass = false;
    }
  } else if (policy.overallPass.mode === 'ALL_SUBJECTS_AND_PERCENTAGE') {
    const aggPct = policy.overallPass.aggregatePercentage ?? 33;
    if (overallPercentage < aggPct) {
      overallPass = false;
    }
  }

  const { grade: overallGrade, gradePoint: overallGradePoint } = findGradeBand(
    overallPercentage,
    gradingBands,
  );

  return {
    subjects: subjectOutputs,
    totalFull: totalFullHundredths / 100,
    totalObtained: totalObtainedHundredths / 100,
    percentage: overallPercentage,
    percentageRaw: Number(rawOverallPercentage.toFixed(6)),
    grade: overallGrade,
    gradePoint: overallGradePoint,
    resultStatus: overallPass ? 'PASS' : 'FAIL',
    includedSubjects: includedCount,
    absentSubjects: absentCount,
    exemptedSubjects: exemptedCount,
    policyVersion: policy.version,
  };
}

function findGradeBand(
  percentage: number,
  bands: GradingBandInput[],
): { grade: string | null; gradePoint: number | null; isPass: boolean | null } {
  if (bands.length === 0) return { grade: null, gradePoint: null, isPass: null };

  const sorted = [...bands].sort((a, b) => b.minPercentage - a.minPercentage);

  for (const b of sorted) {
    const isTopBand = b.maxPercentage === 100;
    if (
      (percentage >= b.minPercentage && percentage < b.maxPercentage) ||
      (isTopBand && percentage === 100)
    ) {
      return { grade: b.grade, gradePoint: b.gradePoint, isPass: b.isPass };
    }
  }

  // Fallback to lowest band if exactly 0 and minPercentage is 0
  const lowest = sorted[sorted.length - 1];
  if (lowest && percentage === lowest.minPercentage) {
    return { grade: lowest.grade, gradePoint: lowest.gradePoint, isPass: lowest.isPass };
  }

  return { grade: null, gradePoint: null, isPass: null };
}
