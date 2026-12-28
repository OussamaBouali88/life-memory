import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { createCorsOptions } from './lib/cors-origins.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import routes from './routes/index.js';

const app = express();

app.disable('x-powered-by');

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

app.use((error, _req, res, _next) => {
  const status = error.status ?? 500;
  // 501 is an intentional "not implemented yet" response, not a server fault.
  if (status >= 500 && status !== 501) {
    console.error(error);
  }
  res.status(status).json({
    // 501 stubs are intentional: keep the ticket message visible to clients.
    error: status >= 500 && status !== 501 ? 'Internal server error' : error.message,
    ...(error.details ? { details: error.details } : {}),
  });
});

export default app;
