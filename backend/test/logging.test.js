import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-logging-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.DATABASE_URL = '';

const { createErrorReporter } = await import('../src/lib/error-monitor.js');
const { createLogger, redactSensitive, safePath } = await import('../src/lib/logger.js');
const { createApp } = await import('../src/app.js');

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
    error: Object.assign(new Error('failed for Bearer abc123'), { code: 'E_DB' }),
  });

  assert.deepEqual(result, { sent: true, status: 202 });
  assert.equal(sent.url, 'https://monitor.example.com/incidents');
  const payload = JSON.parse(sent.body);
  assert.equal(payload.requestId, 'req-1');
  assert.equal(payload.path, '/api/memories');
  assert.equal(payload.error.code, 'E_DB');
  assert.ok(!sent.body.includes('one-time-secret'));
  assert.ok(!sent.body.includes('abc123'));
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

  assert.ok(lines.some((entry) => entry.message === 'request' && entry.path === '/health' && entry.status === 200));
  assert.ok(lines.some((entry) => entry.message === 'request' && entry.path === '/api/no-such-route' && entry.status === 404));
  const serialized = JSON.stringify(lines);
  assert.ok(!serialized.includes('should-not-be-logged'));
  assert.ok(!serialized.includes('also-secret'));
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
