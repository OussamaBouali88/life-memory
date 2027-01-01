import { z } from 'zod';
import { calendarDaySchema } from './calendar.js';

/** GET /api/timeline query params (LM-250). */
export const timelineQuerySchema = z.object({
  date: calendarDaySchema.optional(),
});
