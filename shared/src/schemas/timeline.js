import { z } from 'zod';
import { calendarDaySchema } from './calendar.js';

/** Timeline granularities (LM-251) and the period a timeline request anchors on. */
export const TIMELINE_VIEWS = ['day', 'week', 'month', 'year'];

export const TIMELINE_VIEW_OPTIONS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

/** GET /api/timeline query params (LM-250/251/252). */
export const timelineQuerySchema = z.object({
  view: z.enum(TIMELINE_VIEWS).default('day'),
  date: calendarDaySchema.optional(),
});

/** GET /api/on-this-day query params (LM-253). */
export const onThisDayQuerySchema = z.object({
  date: calendarDaySchema.optional(),
});
