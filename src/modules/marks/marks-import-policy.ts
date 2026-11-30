import type { ImportRowError } from '../../shared/bulk-import.js';
import type { MarksImportRow } from './marks.schemas.js';

/**
 * Teacher uploads are scoped by the marksheet route to one subject. This guard
 * additionally keeps each row to one evaluation column, matching the single
 * subject / single evaluation layout exposed in the import sheet settings.
 */
export function teacherMarksImportErrors(rows: MarksImportRow[]): ImportRowError[] {
  const errors: ImportRowError[] = [];
  const evaluationIds = new Set<string>();

  for (const row of rows) {
    if (row.components.length !== 1) {
      errors.push({
        row: row.sourceRow ?? 0,
        column: 'components',
        code: 'INVALID_ROW',
        message: 'Teacher imports must contain exactly one evaluation per row.',
      });
      continue;
    }
    evaluationIds.add(row.components[0]!.componentId);
  }

  if (evaluationIds.size > 1) {
    errors.push({
      row: 0,
      column: 'components',
      code: 'INVALID_ROW',
      message: 'A teacher import can only include one evaluation.',
    });
  }

  return errors;
}
