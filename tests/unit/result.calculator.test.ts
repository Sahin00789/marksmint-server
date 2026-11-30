import { describe, expect, it } from 'vitest';
import {
  calculateExamResult,
  CalculationError,
  componentFullMarks,
  roundScaled,
  type CalculationComponentInput,
  type CalculationInput,
  type CalculationSubjectInput,
  type GradingBandInput,
} from '../../src/modules/results/result.calculator.js';
import type { ExamResultPolicy } from '../../src/modules/results/result.calculator.js';

const defaultGradingBands: GradingBandInput[] = [
  { grade: 'A+', minPercentage: 90, maxPercentage: 100, gradePoint: 10, isPass: true, sortOrder: 1 },
  { grade: 'A', minPercentage: 80, maxPercentage: 90, gradePoint: 9, isPass: true, sortOrder: 2 },
  { grade: 'B', minPercentage: 70, maxPercentage: 80, gradePoint: 8, isPass: true, sortOrder: 3 },
  { grade: 'C', minPercentage: 60, maxPercentage: 70, gradePoint: 7, isPass: true, sortOrder: 4 },
  { grade: 'D', minPercentage: 40, maxPercentage: 60, gradePoint: 5, isPass: true, sortOrder: 5 },
  { grade: 'F', minPercentage: 0, maxPercentage: 40, gradePoint: 0, isPass: false, sortOrder: 6 },
];

const defaultPolicy: ExamResultPolicy = {
  version: 1,
  rounding: { mode: 'HALF_UP', decimals: 2 },
  subjectPass: { minPercentage: 33 },
  overallPass: { mode: 'ALL_SUBJECTS' },
  absent: { includeInAggregate: true, failsSubject: true, failsOverall: true },
  exempted: { excludeFromAggregate: true, ignoreForSubjectPass: true },
  optionalSubjects: { mode: 'REGULAR', failureAffectsOverall: true },
  minimumIncludedSubjects: 1,
};

function component(id: string, maxMarks: number, obtained: number | null): CalculationComponentInput {
  return { id, name: id, type: 'TOTAL', maxMarks, obtained };
}

function subject(
  subjectId: string,
  name: string,
  obtained: number | null,
  overrides: Partial<CalculationSubjectInput> = {},
): CalculationSubjectInput {
  return {
    subjectId,
    name,
    isOptional: false,
    displayOrder: 1,
    status: 'PRESENT',
    components: [component(`${subjectId}-c`, 100, obtained)],
    ...overrides,
  };
}

describe('Result calculator unit tests', () => {
  it('derives subject full marks from evaluation components', () => {
    expect(componentFullMarks([component('c1', 70, 60), component('c2', 30, 25)])).toBe(100);
  });

  it('calculates standard 5 subjects correctly with totals, percentage, grade, and status', () => {
    const input: CalculationInput = {
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      subjects: [
        subject('sub-1', 'English', 85, { displayOrder: 1 }),
        subject('sub-2', 'Math', 95, { displayOrder: 2 }),
        subject('sub-3', 'Science', 90, { displayOrder: 3 }),
        subject('sub-4', 'History', 80, { displayOrder: 4 }),
        subject('sub-5', 'Geography', 85, { displayOrder: 5 }),
      ],
    };

    const result = calculateExamResult(input);
    expect(result.totalFull).toBe(500);
    expect(result.totalObtained).toBe(435);
    expect(result.percentage).toBe(87);
    expect(result.grade).toBe('A');
    expect(result.resultStatus).toBe('PASS');
    expect(result.includedSubjects).toBe(5);
  });

  it('handles multi-component subjects using the component sum as full marks', () => {
    const result = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      subjects: [
        subject('sub-sci', 'Physics', null, {
          components: [component('c-th', 70, 60), component('c-pr', 30, 25)],
        }),
      ],
    });

    expect(result.subjects[0]?.fullMarks).toBe(100);
    expect(result.totalFull).toBe(100);
    expect(result.totalObtained).toBe(85);
    expect(result.percentage).toBe(85);
    expect(result.resultStatus).toBe('PASS');
  });

  it('uses grading band isPass for subject outcome, with a percentage fallback', () => {
    const banded = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      subjects: [
        subject('pass', 'Passing', 60),
        subject('fail', 'Failing', 35, { displayOrder: 2 }),
      ],
    });
    expect(banded.subjects.find((item) => item.subjectId === 'pass')?.outcome).toBe('PASS');
    expect(banded.subjects.find((item) => item.subjectId === 'fail')?.outcome).toBe('FAIL');
    expect(banded.resultStatus).toBe('FAIL');

    const fallback = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: [],
      subjects: [
        subject('pass', 'Passing', 40),
        subject('fail', 'Failing', 30, { displayOrder: 2 }),
      ],
    });
    expect(fallback.subjects.find((item) => item.subjectId === 'pass')?.outcome).toBe('PASS');
    expect(fallback.subjects.find((item) => item.subjectId === 'fail')?.outcome).toBe('FAIL');
  });

  it('uses per-subject grading bands when provided', () => {
    const strictBands: GradingBandInput[] = [
      { grade: 'P', minPercentage: 0, maxPercentage: 100, gradePoint: 1, isPass: false, sortOrder: 1 },
    ];
    const result = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      gradingBandsBySubject: { strict: strictBands },
      subjects: [subject('strict', 'Strict', 90)],
    });
    expect(result.subjects[0]?.outcome).toBe('FAIL');
  });

  it('rejects subjects with no evaluation components', () => {
    expect(() =>
      calculateExamResult({
        policy: defaultPolicy,
        gradingBands: defaultGradingBands,
        subjects: [subject('empty', 'Empty', null, { components: [] })],
      }),
    ).toThrowError(CalculationError);
  });

  it('correctly handles exempted subject without affecting aggregate totals', () => {
    const result = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      subjects: [
        subject('sub-1', 'English', 80),
        subject('sub-2', 'Physical Education', null, {
          status: 'EXEMPTED',
          displayOrder: 2,
        }),
      ],
    });

    expect(result.totalFull).toBe(100); // Only English is included
    expect(result.totalObtained).toBe(80);
    expect(result.percentage).toBe(80);
    expect(result.exemptedSubjects).toBe(1);
    expect(result.subjects[1]?.outcome).toBe('EXEMPT');
    expect(result.subjects[1]?.includedInAggregate).toBe(false);
  });

  it('handles optional subjects with BEST_OF_N mode and deterministic tie-breaking', () => {
    const result = calculateExamResult({
      policy: {
        ...defaultPolicy,
        optionalSubjects: { mode: 'BEST_OF_N', bestOfN: 1, failureAffectsOverall: false },
      },
      gradingBands: defaultGradingBands,
      subjects: [
        subject('sub-main', 'Main Subject', 80),
        subject('opt-art', 'Art', 95, { isOptional: true, displayOrder: 2 }),
        subject('opt-music', 'Music', 70, { isOptional: true, displayOrder: 3 }),
      ],
    });

    // Art (95) should be selected over Music (70)
    expect(result.totalFull).toBe(200); // Main (100) + Art (100)
    expect(result.totalObtained).toBe(175); // 80 + 95
    expect(result.percentage).toBe(87.5);
    const artSubject = result.subjects.find((item) => item.subjectId === 'opt-art');
    const musicSubject = result.subjects.find((item) => item.subjectId === 'opt-music');
    expect(artSubject?.includedInAggregate).toBe(true);
    expect(musicSubject?.includedInAggregate).toBe(false);
  });

  it('throws INCOMPLETE when a required subject is NOT_ENTERED', () => {
    expect(() =>
      calculateExamResult({
        policy: defaultPolicy,
        gradingBands: defaultGradingBands,
        subjects: [subject('sub-1', 'English', null, { status: 'NOT_ENTERED' })],
      }),
    ).toThrowError(CalculationError);
  });

  it('tests scaled integer rounding modes correctly', () => {
    // HALF_UP
    expect(roundScaled(87.125, 'HALF_UP', 2)).toBe(87.13);
    expect(roundScaled(87.124, 'HALF_UP', 2)).toBe(87.12);

    // HALF_EVEN (bankers rounding)
    expect(roundScaled(2.5, 'HALF_EVEN', 0)).toBe(2); // 2 is even
    expect(roundScaled(3.5, 'HALF_EVEN', 0)).toBe(4); // 4 is even

    // FLOOR & CEIL
    expect(roundScaled(87.99, 'FLOOR', 0)).toBe(87);
    expect(roundScaled(87.01, 'CEIL', 0)).toBe(88);
  });

  it('counts an optional subject in the aggregate when countInAggregate is true', () => {
    const result = calculateExamResult({
      policy: {
        ...defaultPolicy,
        optionalSubjects: { mode: 'EXCLUDE_FROM_AGGREGATE', failureAffectsOverall: true },
      },
      gradingBands: defaultGradingBands,
      subjects: [
        subject('main', 'English', 80),
        subject('opt-art', 'Art', 90, { isOptional: true, countInAggregate: true, displayOrder: 2 }),
      ],
    });

    expect(result.totalFull).toBe(200);
    expect(result.totalObtained).toBe(170);
    expect(result.percentage).toBe(85);
    expect(result.subjects.find((item) => item.subjectId === 'opt-art')?.includedInAggregate).toBe(true);
  });

  it('keeps an opted-out optional subject visible but out of the aggregate when countInAggregate is false', () => {
    const result = calculateExamResult({
      policy: defaultPolicy,
      gradingBands: defaultGradingBands,
      subjects: [
        subject('main', 'English', 80),
        subject('opt-art', 'Art', 90, {
          isOptional: true,
          countInAggregate: false,
          displayOrder: 2,
        }),
      ],
    });

    expect(result.totalFull).toBe(100);
    expect(result.totalObtained).toBe(80);
    expect(result.percentage).toBe(80);
    expect(result.grade).toBe('A');
    expect(result.includedSubjects).toBe(1);
    expect(result.subjects).toHaveLength(2);
    const art = result.subjects.find((item) => item.subjectId === 'opt-art');
    // The excluded optional still keeps its own total and grade; only the
    // grand total, overall percentage, grade and rank leave it out.
    expect(art?.obtained).toBe(90);
    expect(art?.percentage).toBe(90);
    expect(art?.grade).toBe('A+');
    expect(art?.includedInAggregate).toBe(false);
  });
});
