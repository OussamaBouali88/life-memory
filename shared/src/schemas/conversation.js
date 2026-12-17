import { z } from 'zod';

/** POST /api/conversations */
export const createConversationSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(150).optional(),
  })
  .strict();

/** POST /api/conversations/:id/messages */
export const sendMessageSchema = z
  .object({
    content: z.string().trim().min(1, 'Message cannot be empty').max(10_000),
  })
  .strict();
