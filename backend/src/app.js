import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import routes from './routes/index.js';

const app = express();

app.disable('x-powered-by');

// User-generated content is returned as JSON; prevent MIME sniffing and make
// sure responses can never be rendered as an active HTML document (LM-275).
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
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
