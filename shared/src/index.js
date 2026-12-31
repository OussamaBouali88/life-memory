/**
 * Single source of truth for request/response validation.
 * Import from both the backend and the frontend:
 *   import { registerSchema } from '@life-memory/shared';
 */
export * from './sanitize.js';
export * from './schemas/auth.js';
export * from './schemas/calendar.js';
export * from './schemas/conversation.js';
export * from './schemas/memory.js';
export * from './schemas/privacy.js';
export * from './schemas/search.js';
export * from './schemas/timeline.js';
