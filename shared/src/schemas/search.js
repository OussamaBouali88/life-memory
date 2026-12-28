import { z } from 'zod';
import { sanitizedTextSchema } from '../sanitize.js';
import { uuidSchema } from './memory.js';

/** GET /api/search sort options (LM-258/259). */
export const SEARCH_SORTS = ['relevance', 'newest', 'oldest', 'title'];

export const SEARCH_SORT_OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'title', label: 'Title' },
];

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD');

const tagIdList = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || !value.trim()) return [];
    const ids = [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))];
    if (ids.length > 20) {
      ctx.addIssue({ code: 'custom', message: 'A maximum of 20 tags can be filtered' });
      return z.NEVER;
    }
    if (ids.some((id) => !uuidSchema.safeParse(id).success)) {
      ctx.addIssue({ code: 'custom', message: 'Tag ids must be valid UUIDs' });
      return z.NEVER;
    }
    return ids;
  });

/** GET /api/search query params, shared by backend validation and the frontend helper. */
export const searchQuerySchema = z
  .object({
    q: sanitizedTextSchema({
      max: 2000,
      maxMessage: 'Query must be 2000 characters or less',
    })
      .optional()
      .default(''),
    mode: z.enum(['lexical', 'semantic']).optional(),
    categoryId: uuidSchema.optional(),
    tagIds: tagIdList,
    dateFrom: isoDay.optional(),
    dateTo: isoDay.optional(),
    sort: z.enum(SEARCH_SORTS).default('relevance'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .refine(
    (value) => !(value.dateFrom && value.dateTo) || value.dateFrom <= value.dateTo,
    { path: ['dateTo'], message: 'End date must be on or after start date' },
  );
