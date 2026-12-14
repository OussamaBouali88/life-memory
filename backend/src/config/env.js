import dotenv from 'dotenv';
import { z } from 'zod';

// Load backend/.env into process.env before validation.
dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    JWT_SECRET: z.string().min(16).optional(),
    // Rotating refresh token lifetime (LM-225). Access tokens stay at 15m.
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    DATABASE_URL: z.string().optional(),

    // Links inside transactional emails point at the web client (LM-227).
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    MAIL_FROM: z.string().default('LIFE MEMORY <no-reply@life-memory.app>'),
    // "console" prints emails to the server log; "webhook" POSTs them as JSON.
    MAIL_TRANSPORT: z.enum(['console', 'webhook']).default('console'),
    MAIL_WEBHOOK_URL: z.string().url().optional(),
    // Explicit opt-in for returning one-time links in HTTP responses (local only).
    DEV_MAIL_LINKS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === 'production' && !value.JWT_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET is required in production',
      });
    }

    if (value.NODE_ENV === 'production' && value.DEV_MAIL_LINKS) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_MAIL_LINKS'],
        message: 'DEV_MAIL_LINKS must be false in production',
      });
    }

    // Without a URL the webhook transport would silently fall back to printing
    // messages (including reset links) to stdout.
    if (value.MAIL_TRANSPORT === 'webhook' && !value.MAIL_WEBHOOK_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_WEBHOOK_URL'],
        message: 'MAIL_WEBHOOK_URL is required when MAIL_TRANSPORT=webhook',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

export const env = parsed.data;
