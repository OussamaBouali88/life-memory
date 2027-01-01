import { z } from 'zod';

/**
 * Calendar day in YYYY-MM-DD form. The shape check alone would accept
 * impossible dates like 2026-02-30, so the parsed UTC date must round-trip to
 * the same string.
 */
export const calendarDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Date must be a real calendar date');
