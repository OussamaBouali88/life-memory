import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-rate-limit-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-rate-limit-test-secret-2026';
process.env.RATE_LIMIT_WINDOW_MS = '60000';
process.env.RATE_LIMIT_MAX = '6';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.AUTH_RATE_LIMIT_MAX = '2';

const { createRateLimiter } = await import('../src/middleware/rateLimit.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

test('auth routes have a stricter limit than general API routes', async () => {
  const login = (password) =>
    fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password }),
    });

  const first = await login('WrongPassword!1');
  assert.equal(first.status, 401);
  assert.equal(first.headers.get('ratelimit-limit'), '2');
  assert.equal(first.headers.get('ratelimit-remaining'), '1');

  const second = await login('WrongPassword!2');
  assert.equal(second.status, 401);
  assert.equal(second.headers.get('ratelimit-remaining'), '0');

  const blocked = await login('WrongPassword!3');
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), {
    error: 'Too many authentication attempts, please try again later',
  });
  assert.equal(blocked.headers.get('ratelimit-limit'), '2');
  assert.equal(blocked.headers.get('ratelimit-remaining'), '0');
  const retryAfter = Number(blocked.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60);

  // The three auth attempts above also count against the general bucket (max 6),
  // so three more API requests are allowed before the general limiter trips.
  for (let i = 0; i < 3; i += 1) {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('ratelimit-limit'), '6');
    assert.equal(health.headers.get('ratelimit-remaining'), String(2 - i));
  }

  const limited = await fetch(`${base}/health`);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'Too many requests, please try again later' });
  assert.equal(limited.headers.get('ratelimit-remaining'), '0');
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});

test('rate limiter resets after the window and tracks clients independently', () => {
  let current = 1_000_000;
  const limiter = createRateLimiter({
    windowMs: 10_000,
    max: 2,
    keyGenerator: (req) => req.clientKey,
    now: () => current,
  });

  const headers = {};
  const res = {
    setHeader: (name, value) => {
      headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  let nextCalls = 0;
  const next = () => {
    nextCalls += 1;
  };

  limiter({ clientKey: 'a' }, res, next);
  limiter({ clientKey: 'a' }, res, next);
  limiter({ clientKey: 'a' }, res, next);
  assert.equal(nextCalls, 2);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'Too many requests, please try again later');

  // Another client still has its own quota.
  limiter({ clientKey: 'b' }, res, next);
  assert.equal(nextCalls, 3);

  // After the window expires, the original client is allowed again.
  current += 10_001;
  limiter({ clientKey: 'a' }, res, next);
  assert.equal(nextCalls, 4);
  assert.equal(headers['RateLimit-Remaining'], '1');
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
