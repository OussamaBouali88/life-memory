import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-logging-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.DATABASE_URL = '';

const { createErrorReporter } = await import('../src/lib/error-monitor.js');
const { HttpError } = await import('../src/lib/http-error.js');
const { createLogger, redactSensitive, safePath } = await import('../src/lib/logger.js');
const { createApp, createErrorHandler } = await import('../src/app.js');
const { default: express } = await import('express');

test('redactSensitive masks credentials, tokens and secret keys recursively', () => {
  const redacted = redactSensitive({
    password: 'StrongPass123!',
    nested: { refreshToken: 'opaque-secret', authorization: 'Bearer abc.def.ghi' },
    note: 'Authorization: Bearer super-secret-token',
    url: 'postgresql://alice:supersecret@db.example.com:5432/life_memory',
    safe: 'Rome trip',
  });

  assert.equal(redacted.password, '[redacted]');
  assert.equal(redacted.nested.refreshToken, '[redacted]');
  assert.equal(redacted.nested.authorization, '[redacted]');
  assert.ok(!JSON.stringify(redacted).includes('abc.def.ghi'));
  assert.ok(!JSON.stringify(redacted).includes('super-secret-token'));
  assert.ok(!JSON.stringify(redacted).includes('supersecret'));
  assert.equal(redacted.safe, 'Rome trip');

  const error = redactSensitive(new Error('failed with Bearer xyz'));
  assert.equal(error.name, 'Error');
  assert.equal(error.message, 'failed with Bearer [redacted]');
});

test('safePath strips query strings that may carry one-time tokens', () => {
  assert.equal(safePath('/api/auth/verify-email?token=one-time-secret'), '/api/auth/verify-email');
  assert.equal(safePath('/api/health'), '/api/health');
});

test('createLogger emits JSON lines, respects the level threshold and redacts', () => {
  const lines = [];
  const logger = createLogger({
    level: 'warn',
    write: (line) => lines.push(line),
    now: () => '2026-12-31T00:00:00.000Z',
  });

  assert.equal(logger.info('ignored'), null);
  logger.warn('suspicious input', { password: 'secret', bearer: 'Bearer abc123' });
  logger.error('boom', { code: 'E_TEST' });

  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.equal(first.level, 'warn');
  assert.equal(first.service, 'life-memory-backend');
  assert.equal(first.timestamp, '2026-12-31T00:00:00.000Z');
  assert.equal(first.password, '[redacted]');
  assert.ok(!lines[0].includes('abc123'));
  assert.equal(JSON.parse(lines[1]).code, 'E_TEST');

  const eventLine = logger.error('unhandled_error', { message: 'raw failure', timestamp: 'x', level: 'info' });
  const event = JSON.parse(eventLine);
  assert.equal(event.message, 'unhandled_error');
  assert.equal(event.level, 'error');
  assert.equal(event.timestamp, '2026-12-31T00:00:00.000Z');
});

test('errorReporter sends a redacted incident only when a webhook is configured', async () => {
  const inactive = createErrorReporter({ webhookUrl: undefined, fetchImpl: async () => { throw new Error('should not be called'); } });
  assert.deepEqual(await inactive.report({ status: 500 }), { sent: false, reason: 'not-configured' });

  let sent;
  const reporter = createErrorReporter({
    webhookUrl: 'https://monitor.example.com/incidents',
    environment: 'test',
    now: () => '2026-12-31T00:00:00.000Z',
    fetchImpl: async (url, options) => {
      sent = { url, ...options };
      return { ok: true, status: 202 };
    },
  });

  const result = await reporter.report({
    requestId: 'req-1',
    method: 'GET',
    path: '/api/memories?token=one-time-secret',
    status: 500,
    error: Object.assign(new Error('failed for Bearer abc123 at /private/storage/alice/rome.jpg'), {
      code: 'E_DB',
    }),
  });

  assert.deepEqual(result, { sent: true, status: 202 });
  assert.equal(sent.url, 'https://monitor.example.com/incidents');
  const payload = JSON.parse(sent.body);
  assert.equal(payload.requestId, 'req-1');
  assert.equal(payload.path, '/api/memories');
  assert.equal(payload.error.code, 'E_DB');
  assert.ok(!sent.body.includes('one-time-secret'));
  assert.ok(!sent.body.includes('abc123'));
  assert.ok(!sent.body.includes('/private/storage/alice/rome.jpg'));
  assert.ok(payload.error.message.includes('[path]'));
});

test('HTTP responses carry X-Request-Id and access logs never include query tokens', async () => {
  const lines = [];
  const log = createLogger({
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line)),
  });
  const app = createApp({ log, reporter: createErrorReporter({ webhookUrl: undefined }) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const ok = await fetch(`${base}/api/health?token=should-not-be-logged`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);

    const missing = await fetch(`${base}/api/no-such-route?token=also-secret`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  assert.ok(lines.some((entry) => entry.message === 'request' && entry.path === '/api/health' && entry.status === 200));
  assert.ok(lines.some((entry) => entry.message === 'request' && entry.path === '/api/no-such-route' && entry.status === 404));
  const serialized = JSON.stringify(lines);
  assert.ok(!serialized.includes('should-not-be-logged'));
  assert.ok(!serialized.includes('also-secret'));
});

test('HTTP 500 is logged as unhandled_error and reported to the webhook', async () => {
  const lines = [];
  const log = createLogger({
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line)),
  });
  let sent;
  let reportCalls = 0;
  const reporter = createErrorReporter({
    webhookUrl: 'https://monitor.example.com/incidents',
    environment: 'test',
    fetchImpl: async (url, options) => {
      reportCalls += 1;
      sent = { url, ...options };
      return { ok: true, status: 202 };
    },
  });
  const app = createApp({ log, reporter });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  // Load the store cache first, then make the JSON store write fail: renaming
  // the temp file onto a directory errors during POST /api/auth/register.
  const prime = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'StrongPass123!' }),
  });
  assert.equal(prime.status, 401);
  await mkdir(process.env.STORE_FILE, { recursive: true });

  let response;
  let body;
  try {
    response = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'boom@example.com', password: 'StrongPass123!' }),
    });
    body = await response.json();
    // The reporter is fire-and-forget.
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  assert.equal(response.status, 500);
  assert.equal(body.error, 'Internal server error');
  const requestId = response.headers.get('x-request-id');
  assert.match(requestId, /^[0-9a-f-]{36}$/);

  const errors = lines.filter((entry) => entry.message === 'unhandled_error');
  assert.equal(errors.length, 1);
  const errorEntry = errors[0];
  assert.equal(errorEntry.level, 'error');
  assert.equal(errorEntry.requestId, requestId);
  assert.equal(errorEntry.path, '/api/auth/register');
  assert.equal(errorEntry.status, 500);
  assert.equal(errorEntry.errorName, 'Error');
  assert.ok(errorEntry.errorMessage);
  assert.ok(!lines.some((entry) => entry.message === errorEntry.errorMessage));
  assert.ok(
    lines.some((entry) => entry.message === 'request' && entry.path === '/api/auth/register' && entry.status === 500),
  );

  assert.equal(reportCalls, 1);
  const payload = JSON.parse(sent.body);
  assert.equal(payload.requestId, requestId);
  assert.equal(payload.path, '/api/auth/register');
  assert.equal(payload.status, 500);
  assert.ok(!sent.body.includes(process.env.STORE_FILE));
  assert.ok(payload.error.message.includes('[path]'));
});

test('intentional 501 responses are neither logged as unhandled_error nor reported', async () => {
  const lines = [];
  const log = createLogger({
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line)),
  });
  let reportCalls = 0;
  const reporter = {
    async report() {
      reportCalls += 1;
      return { sent: true, status: 200 };
    },
  };
  const app = express();
  app.use((req, _res, next) => {
    req.requestId = 'req-501';
    next();
  });
  app.get('/api/not-implemented', () => {
    throw new HttpError(501, 'Not implemented');
  });
  app.use(createErrorHandler({ log, reporter }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const response = await fetch(`${base}/api/not-implemented`);
    assert.equal(response.status, 501);
    assert.equal((await response.json()).error, 'Not implemented');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  assert.ok(!lines.some((entry) => entry.message === 'unhandled_error'));
  assert.equal(reportCalls, 0);
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
