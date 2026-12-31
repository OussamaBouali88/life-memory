import dotenv from 'dotenv';
import { z } from 'zod';
import { parseAllowedOrigins } from '../lib/cors-origins.js';
import { parseTrustProxy } from '../lib/trust-proxy.js';

// Load backend/.env into process.env before validation.
dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Structured logging and optional error-monitoring webhook (LM-289).
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    ERROR_REPORTING_WEBHOOK: z.string().url().optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    // Bind interface (LM-287): loopback by default so the API is only reachable
    // through the reverse proxy; set 0.0.0.0 only when nothing proxies it.
    HOST: z.string().trim().min(1).default('127.0.0.1'),
    // Exact allowed browser origins, comma-separated (LM-274). No wildcards.
    CORS_ORIGIN: z
      .string()
      .default('http://localhost:5173')
      .refine(
        (value) => {
          try {
            parseAllowedOrigins(value);
            return true;
          } catch {
            return false;
          }
        },
        { message: 'CORS_ORIGIN must be a comma-separated list of valid http(s) origins without "*"' },
      ),
    // Reverse proxy trust for req.ip behind a proxy (LM-274 / LM-285): false
    // (default, ignore X-Forwarded-For), hop count (1..10), or IP/CIDR list.
    TRUST_PROXY: z
      .string()
      .default('false')
      .refine(
        (value) => {
          try {
            parseTrustProxy(value);
            return true;
          } catch {
            return false;
          }
        },
        {
          message:
            'TRUST_PROXY must be false, a hop count (1-10), or a comma-separated list of IP addresses/subnets without "*"',
        },
      ),
    // Per-IP rate limiting (LM-274). Auth endpoints use a stricter bucket.
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(86_400_000).default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).default(300),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(86_400_000)
      .default(15 * 60 * 1000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).default(30),
    JWT_SECRET: z.string().min(16).optional(),
    // Rotating refresh token lifetime (LM-225). Access tokens stay at 15m.
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    DATABASE_URL: z.string().optional(),

    // AI retrieval + answers (LM-264/265). All optional: without a key the
    // services use deterministic, fully offline fallbacks so local dev and
    // tests never call a paid provider. "semantic" needs real stored embeddings
    // from LM-262 and therefore an embedding provider.
    OPENAI_API_KEY: z.string().trim().optional(),
    OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    OPENAI_EMBEDDING_MODEL: z.string().trim().min(1).max(100).default('text-embedding-3-small'),
    OPENAI_CHAT_MODEL: z.string().trim().min(1).max(100).default('gpt-4o-mini'),
    // pgvector column dimension (LM-262). Offline hashing embeddings have a
    // different size and are skipped, never written to vector(1536).
    AI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(1).max(4096).default(1536),
    // Server-side provider hardening (LM-269). Requests abort after the timeout
    // and oversized inputs are rejected before contacting the provider.
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    AI_MAX_INPUT_CHARS: z.coerce.number().int().min(100).max(100000).default(8000),
    AI_RETRIEVAL_MODE: z.enum(['lexical', 'semantic']).default('lexical'),
    AI_RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(20).default(5),
    AI_RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.15),

    // Private media files (LM-245 / LM-276). Defaults to backend/data/media
    // (gitignored) and is never served by a public static route.
    MEDIA_STORAGE_DIR: z.string().trim().min(1).optional(),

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

    // The console transport prints verification/reset links (one-time secrets)
    // to the server log; production must deliver mail through the webhook.
    if (value.NODE_ENV === 'production' && value.MAIL_TRANSPORT === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'MAIL_TRANSPORT must be webhook in production',
      });
    }

    if (value.AI_RETRIEVAL_MODE === 'semantic' && !value.OPENAI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENAI_API_KEY'],
        message: 'OPENAI_API_KEY is required when AI_RETRIEVAL_MODE=semantic',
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
