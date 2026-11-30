import { and, eq, max, min, sql, type SQLWrapper } from 'drizzle-orm';
import { db, type DbExecutor } from './db.js';
import {
  assessmentComponents,
  examClassConfigurations,
  examSubjectConfigurations,
} from './schema/index.js';

/**
 * Exam-wide dates are derived from the assessment schedule rather than stored
 * on `examinations`. This subquery returns the earliest and latest scheduled
 * component date for every examination that has at least one scheduled
 * component. Exams with no schedule fall back to their academic year dates.
 */
export function examWindow(executor: DbExecutor = db) {
  return executor
    .select({
      schoolId: examClassConfigurations.schoolId,
      examinationId: examClassConfigurations.examinationId,
      startDate: min(assessmentComponents.examDate).as('exam_window_start_date'),
      endDate: max(assessmentComponents.examDate).as('exam_window_end_date'),
    })
    .from(examClassConfigurations)
    .innerJoin(
      examSubjectConfigurations,
      and(
        eq(examSubjectConfigurations.schoolId, examClassConfigurations.schoolId),
        eq(examSubjectConfigurations.examClassConfigurationId, examClassConfigurations.id),
      ),
    )
    .innerJoin(
      assessmentComponents,
      and(
        eq(assessmentComponents.schoolId, examSubjectConfigurations.schoolId),
        eq(assessmentComponents.examSubjectConfigurationId, examSubjectConfigurations.id),
      ),
    )
    .groupBy(examClassConfigurations.schoolId, examClassConfigurations.examinationId)
    .as('exam_window');
}

/** The derived window with the academic year as the unscheduled fallback. */
export function examWindowDates(window: ReturnType<typeof examWindow>, year: {
  startDate: SQLWrapper;
  endDate: SQLWrapper;
}) {
  return {
    startDate: sql<string>`coalesce(${window.startDate}, ${year.startDate})`,
    endDate: sql<string>`coalesce(${window.endDate}, ${year.endDate})`,
  };
}
