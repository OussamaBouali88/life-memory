import { z } from 'zod';
import { sanitizedTextSchema } from '../sanitize.js';

/** POST /api/conversations */
export const createConversationSchema = z
  .object({
    title: sanitizedTextSchema({ min: 1, max: 150, message: 'Title is required' }).optional(),
  })
  .strict();

/** POST /api/conversations/:id/messages */
export const sendMessageSchema = z
  .object({
    content: sanitizedTextSchema({
      min: 1,
      max: 2_000,
      message: 'Message cannot be empty',
      maxMessage: 'Message must be 2000 characters or less',
      multiline: true,
    }),
  })
  .strict();
