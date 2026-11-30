import type { ZodType } from 'zod';
import { z } from 'zod';
import { AppError } from './errors.js';

export const MAX_BULK_IMPORT_ROWS = 5000;
export const MAX_DETAIL_ERRORS = 500;

export interface ImportRowError {
  row: number;
  column: string | null;
  code: string;
  message: string;
  [key: string]: unknown;
}

export const importRowErrorSchema = z.object({
  row: z.number().int(),
  column: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});

export const bulkImportResultSchema = z.object({
  type: z.enum(['STUDENTS', 'MARKS']),
  totalRows: z.number().int(),
  importedRows: z.number().int(),
  /** Rows that matched an existing student and were updated instead of inserted. */
  updatedRows: z.number().int().optional(),
  marksheetId: z.string().nullable(),
  errors: z.array(importRowErrorSchema),
});

export type BulkImportResult = z.infer<typeof bulkImportResultSchema>;

export function rowNumberOf(raw: unknown, index: number): number {
  if (raw && typeof raw === 'object' && 'sourceRow' in raw) {
    const value = Number((raw as Record<string, unknown>).sourceRow);
    if (Number.isInteger(value) && value >= 2) return value;
  }
  return index + 2;
}

/** Parse JSON rows with a strict schema and collect one error per Zod issue. */
export function parseRowsWithSchema<T>(
  rawRows: unknown[],
  schema: ZodType<T>,
): { rows: T[]; errors: ImportRowError[] } {
  const rows: T[] = [];
  const errors: ImportRowError[] = [];

  rawRows.forEach((raw, index) => {
    const rowNumber = rowNumberOf(raw, index);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          row: rowNumber,
          column: issue.path.length > 0 ? issue.path.join('.') : null,
          code: 'INVALID_ROW',
          message: issue.message,
        });
      }
      return;
    }
    const row = parsed.data as T & { sourceRow?: number };
    row.sourceRow = rowNumber;
    rows.push(row);
  });

  return { rows, errors };
}

export function dataOf(row: { sourceRow?: number }): number {
  return row.sourceRow ?? 0;
}

export function addDuplicateErrors<T>(
  rows: T[],
  keyOf: (row: T) => string,
  column: string,
  label: string,
  rowOf: (row: T) => number,
  errors: ImportRowError[],
) {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row);
    const rowNumber = rowOf(row);
    const first = seen.get(key);
    if (first !== undefined) {
      errors.push({
        row: rowNumber,
        column,
        code: 'DUPLICATE_ROW',
        message: `${label} "${key}" also appears on row ${first}.`,
      });
    } else {
      seen.set(key, rowNumber);
    }
  }
}

/** A single invalid row rejects the entire batch; nothing is written. */
export function rejectOnRowErrors(errors: ImportRowError[]): void {
  if (errors.length === 0) return;
  throw new AppError(
    'IMPORT_VALIDATION_FAILED',
    422,
    'Some rows could not be imported. Fix the issues and try again.',
    errors.slice(0, MAX_DETAIL_ERRORS),
  );
}
