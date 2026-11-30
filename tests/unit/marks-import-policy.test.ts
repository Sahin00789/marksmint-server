import { describe, expect, it } from 'vitest';
import { teacherMarksImportErrors } from '../../src/modules/marks/marks-import-policy.js';
import type { MarksImportRow } from '../../src/modules/marks/marks.schemas.js';

const writtenId = '44444444-4444-4444-8444-444444444444';
const oralId = '55555555-5555-4555-8555-555555555555';

function marksRow(
  sourceRow: number,
  componentIds: string[],
): MarksImportRow {
  return {
    sourceRow,
    rollNumber: '1',
    studentName: 'Aarav Sharma',
    status: 'PRESENT',
    components: componentIds.map((componentId) => ({ componentId, obtainedMarks: 10 })),
    note: null,
  };
}

describe('teacherMarksImportErrors', () => {
  it('accepts rows that all use the same single evaluation', () => {
    expect(teacherMarksImportErrors([marksRow(2, [writtenId]), marksRow(3, [writtenId])])).toEqual([]);
  });

  it('rejects a row that contains more than one evaluation', () => {
    const errors = teacherMarksImportErrors([marksRow(2, [writtenId, oralId])]);
    expect(errors).toEqual([
      expect.objectContaining({
        row: 2,
        column: 'components',
        code: 'INVALID_ROW',
      }),
    ]);
  });

  it('rejects rows that use different evaluations', () => {
    const errors = teacherMarksImportErrors([marksRow(2, [writtenId]), marksRow(3, [oralId])]);
    expect(errors).toEqual([
      expect.objectContaining({
        row: 0,
        column: 'components',
        code: 'INVALID_ROW',
      }),
    ]);
  });
});
