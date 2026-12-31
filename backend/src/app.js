import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { createCorsOptions } from './lib/cors-origins.js';
import { errorReporter } from './lib/error-monitor.js';
import { logger, safePath } from './lib/logger.js';
import { parseTrustProxy } from './lib/trust-proxy.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import routes from './routes/index.js';

/**
 * Build the Express app. Logging and the error reporter are injectable so
 * tests can assert on emitted records without capturing stdout (LM-289).
 */
export function createApp({ log = logger, reporter = errorReporter } = {}) {
  const app = express();

  app.disable('x-powered-by');

  // Per-request correlation id + structured access log. Query strings are
  // stripped from the logged path so one-time tokens never land in logs. Capture
  // originalUrl before routing, which rewrites req.path to a stripped path.
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const requestPath = safePath(req.originalUrl);
    const startedAt = Date.now();
    res.on('finish', () => {
      log.info('request', {
        requestId: req.requestId,
        method: req.method,
        path: requestPath,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  });

  // Rate limiting keys on req.ip, so proxy trust must be explicit (LM-274/285).
  app.set('trust proxy', parseTrustProxy(env.TRUST_PROXY));

  // User-generated content is returned as JSON; prevent MIME sniffing and make
  // sure responses can never be rendered as an active HTML document (LM-275).
  // Runs first so error, 403 and 429 responses carry the headers too.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Strict CORS: only configured origins receive CORS headers; other browser
  // origins are rejected before they reach any handler (LM-274).
  app.use(cors(createCorsOptions(env.CORS_ORIGIN)));

  // Rate limit all API traffic before parsing bodies or touching handlers.
  const apiRateLimiter = createRateLimiter({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
  });
  const authRateLimiter = createRateLimiter({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max: env.AUTH_RATE_LIMIT_MAX,
    message: 'Too many authentication attempts, please try again later',
  });
  app.use('/api', apiRateLimiter);

  // Credential and token-entry endpoints get a much tighter bucket to slow down
  // brute force, credential stuffing and registration abuse (LM-274).
  const sensitiveAuthPaths = [
    '/api/auth/register',
    '/api/auth/login',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/verify-email',
  ];
  for (const path of sensitiveAuthPaths) {
    app.use(path, authRateLimiter);
  }

  app.use(express.json({ limit: '1mb' }));

  // All API routes live under /api so the frontend can use one Axios baseURL.
  app.use('/api', routes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(createErrorHandler({ log, reporter }));

  return app;
}

/** Express error handler, exported so 501/5xx behaviour can be tested directly. */
export function createErrorHandler({ log = logger, reporter = errorReporter } = {}) {
  return (error, req, res, _next) => {
    const status = error.status ?? 500;
    const path = safePath(req.originalUrl ?? req.path ?? '');
    // 501 is an intentional "not implemented yet" response, not a server fault.
    if (status >= 500 && status !== 501) {
      log.error('unhandled_error', {
        requestId: req.requestId,
        method: req.method,
        path,
        status,
        code: error.code,
        errorName: error.name,
        errorMessage: error.message,
      });
      // Fire-and-forget: monitoring must never delay or break the response.
      reporter
        .report({ requestId: req.requestId, method: req.method, path, status, error })
        .catch(() => {});
    } else if (status >= 400) {
      log.debug('request_error', {
        requestId: req.requestId,
        method: req.method,
        path,
        status,
        code: error.code,
      });
    }
    res.status(status).json({
      // 501 stubs are intentional: keep the ticket message visible to clients.
      error: status >= 500 && status !== 501 ? 'Internal server error' : error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  };
}

export default createApp();
