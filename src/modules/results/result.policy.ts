import { z } from 'zod';

const roundingSchema = z.object({
  mode: z.enum(['HALF_UP', 'HALF_EVEN', 'FLOOR', 'CEIL']),
  decimals: z.union([z.literal(0), z.literal(1), z.literal(2)]),
});

/** Fixed result rules applied to every examination. */
export const examResultRulesSchema = z
  .object({
    version: z.literal(1),
    rounding: roundingSchema,
    /** Fallback used only when no grading band covers the subject percentage. */
    subjectPass: z.object({
      minPercentage: z.number().min(0).max(100),
    }),
    overallPass: z
      .object({
        mode: z.enum([
          'ALL_SUBJECTS',
          'MIN_SUBJECTS',
          'AGGREGATE_PERCENTAGE',
          'ALL_SUBJECTS_AND_PERCENTAGE',
        ]),
        minSubjects: z.number().int().min(1).optional(),
        aggregatePercentage: z.number().min(0).max(100).optional(),
      })
      .superRefine((value, ctx) => {
        if (
          (value.mode === 'MIN_SUBJECTS' || value.mode === 'ALL_SUBJECTS_AND_PERCENTAGE') &&
          value.minSubjects === undefined &&
          value.mode === 'MIN_SUBJECTS'
        ) {
          ctx.addIssue({ code: 'custom', message: 'minSubjects is required for MIN_SUBJECTS.' });
        }
        if (
          (value.mode === 'AGGREGATE_PERCENTAGE' ||
            value.mode === 'ALL_SUBJECTS_AND_PERCENTAGE') &&
          value.aggregatePercentage === undefined
        ) {
          ctx.addIssue({
            code: 'custom',
            message: 'aggregatePercentage is required for this pass mode.',
          });
        }
      }),
    absent: z.object({
      includeInAggregate: z.boolean(),
      failsSubject: z.boolean(),
      failsOverall: z.boolean(),
    }),
    exempted: z.object({
      excludeFromAggregate: z.boolean(),
      ignoreForSubjectPass: z.boolean(),
    }),
    optionalSubjects: z
      .object({
        mode: z.enum(['REGULAR', 'EXCLUDE_FROM_AGGREGATE', 'BEST_OF_N']),
        bestOfN: z.number().int().min(1).optional(),
        failureAffectsOverall: z.boolean(),
      })
      .superRefine((value, ctx) => {
        if (value.mode === 'BEST_OF_N' && value.bestOfN === undefined) {
          ctx.addIssue({ code: 'custom', message: 'bestOfN is required for BEST_OF_N.' });
        }
        if (value.mode !== 'BEST_OF_N' && value.bestOfN !== undefined) {
          ctx.addIssue({ code: 'custom', message: 'bestOfN is only valid for BEST_OF_N.' });
        }
      }),
    minimumIncludedSubjects: z.number().int().min(1),
  })
  .strict();

export type ExamResultRules = z.infer<typeof examResultRulesSchema>;

/** School-wide calculation rules. Grades come from the school's grading scheme bands. */
export const EXAM_RESULT_RULES: ExamResultRules = {
  version: 1,
  rounding: { mode: 'HALF_UP', decimals: 2 },
  subjectPass: { minPercentage: 33 },
  overallPass: { mode: 'ALL_SUBJECTS_AND_PERCENTAGE', aggregatePercentage: 33 },
  absent: { includeInAggregate: false, failsSubject: true, failsOverall: true },
  exempted: { excludeFromAggregate: true, ignoreForSubjectPass: true },
  optionalSubjects: { mode: 'REGULAR', failureAffectsOverall: true },
  minimumIncludedSubjects: 1,
};

