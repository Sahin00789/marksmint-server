import { z } from 'zod';

export const timezoneSchema = z.string().refine(
  (timeZone) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Use a valid IANA timezone, for example Africa/Lagos.' },
);

export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Use a real calendar date.');

export const uuidSchema = z.string().uuid();
