import { describe, expect, it } from 'vitest';
import { bulkImportResultSchema } from '../../src/shared/bulk-import.js';
import {
  marksImportBodySchema,
  marksImportRowSchema,
} from '../../src/modules/marks/marks.schemas.js';
import {
  studentImportBodySchema,
  studentImportRowSchema,
} from '../../src/modules/students/students.schemas.js';

const validStudentRow = {
  sourceRow: 2,
  fullName: 'Aarav Sharma',
  dateOfBirth: '2015-04-12',
  gender: 'MALE',
  guardianName: 'Riya Sharma',
  guardianMobile: '98765 43210',
  address: '12 Oak Street',
  email: '',
  rollNumber: '1',
};

const componentId = '44444444-4444-4444-8444-444444444444';

const validMarksRow = {
  sourceRow: 2,
  rollNumber: '1',
  studentName: 'Aarav Sharma',
  status: 'PRESENT',
  components: [{ componentId, obtainedMarks: 45.5 }],
  note: null,
};

describe('Student import row schema', () => {
  it('accepts a row with mobile number and address', () => {
    expect(studentImportRowSchema.safeParse(validStudentRow).success).toBe(true);
  });

  it('rejects rows with a blank mobile number or address', () => {
    const result = studentImportRowSchema.safeParse({
      ...validStudentRow,
      guardianMobile: '',
      address: '',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join('.'));
      expect(paths).toContain('guardianMobile');
      expect(paths).toContain('address');
    }
  });

  it('rejects malformed mobile numbers', () => {
    expect(
      studentImportRowSchema.safeParse({ ...validStudentRow, guardianMobile: 'call me' }).success,
    ).toBe(false);
  });
});

describe('Marks import row schema', () => {
  it('accepts component marks with up to two decimals', () => {
    expect(marksImportRowSchema.safeParse(validMarksRow).success).toBe(true);
  });

  it('rejects marks with more than two decimals', () => {
    expect(
      marksImportRowSchema.safeParse({
        ...validMarksRow,
        components: [{ componentId, obtainedMarks: 12.345 }],
      }).success,
    ).toBe(false);
  });
});

const yearId = '11111111-1111-4111-8111-111111111111';
const classId = '22222222-2222-4222-8222-222222222222';

describe('Module-specific import request schemas', () => {
  it('accepts a student batch with its placement', () => {
    expect(
      studentImportBodySchema.safeParse({
        academicYearId: yearId,
        classId,
        rows: [validStudentRow],
      }).success,
    ).toBe(true);
  });

  it('requires the placement for a student batch', () => {
    expect(studentImportBodySchema.safeParse({ classId, rows: [validStudentRow] }).success).toBe(
      false,
    );
  });

  it('requires at least one row and rejects unknown keys and empty batches', () => {
    expect(marksImportBodySchema.safeParse({ rows: [] }).success).toBe(false);
    expect(marksImportBodySchema.safeParse({ jobId: yearId, rows: [validMarksRow] }).success).toBe(
      false,
    );
  });

  it('accepts a partial batch for a single evaluation upload', () => {
    expect(
      marksImportBodySchema.safeParse({ partial: true, rows: [validMarksRow] }).success,
    ).toBe(true);
  });
});

describe('Import result schema', () => {
  it('describes total and imported counts with row errors', () => {
    const parsed = bulkImportResultSchema.safeParse({
      type: 'STUDENTS',
      totalRows: 3,
      importedRows: 2,
      marksheetId: null,
      errors: [{ row: 4, column: 'rollNumber', code: 'DUPLICATE_ROW', message: 'Already used' }],
    });
    expect(parsed.success).toBe(true);
  });
});
