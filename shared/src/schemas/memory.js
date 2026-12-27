import { z } from 'zod';
import { sanitizedTextSchema } from '../sanitize.js';

const title = sanitizedTextSchema({ min: 1, max: 150, message: 'Title is required' });
const description = sanitizedTextSchema({ max: 5000, multiline: true }).optional();
const namedText = sanitizedTextSchema({ min: 1, max: 80, message: 'Name is required' });
/** Ids sent by clients must be real UUIDs (also used for :id path params). */
export const uuidSchema = z.string().trim().uuid('Must be a valid UUID');
export const idParamSchema = z.object({ id: uuidSchema });
export const memoryIdParamSchema = z.object({ memoryId: uuidSchema });
export const mediaIdParamSchema = z.object({ memoryId: uuidSchema, mediaId: uuidSchema });

/**
 * `z.coerce.date()` alone turns null into new Date(null) = 1970-01-01.
 * null must survive so PATCH can clear a memory's date.
 */
const optionalDate = z.preprocess(
  (value) => (value === null ? null : value),
  z.coerce.date().nullable().optional(),
);

/** POST /api/memories */
export const createMemorySchema = z
  .object({
    title,
    description,
    date: optionalDate,
    location: sanitizedTextSchema({ max: 150 }).optional(),
    categoryId: uuidSchema.nullable().optional(),
    tagIds: z.array(uuidSchema).max(20).optional(),
    isFavorite: z.boolean().optional(),
  })
  .strict();

/** PATCH /api/memories/:id */
export const updateMemorySchema = createMemorySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    path: ['body'],
    message: 'Provide at least one field to update',
  });

/** GET list pagination query */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** POST /api/categories and PATCH /api/categories/:id */
export const namedResourceSchema = z
  .object({
    name: namedText,
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #3b82f6')
      .optional(),
  })
  .strict();

export const updateNamedResourceSchema = namedResourceSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    path: ['body'],
    message: 'Provide at least one field to update',
  });

/** Tags have no colour; reject `color` instead of silently dropping it. */
export const tagSchema = z
  .object({
    name: namedText,
  })
  .strict();

export const updateTagSchema = tagSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    path: ['body'],
    message: 'Provide at least one field to update',
  });
