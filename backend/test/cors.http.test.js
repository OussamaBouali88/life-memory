import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-cors-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-cors-test-secret-2026';
process.env.CORS_ORIGIN = 'http://localhost:5173, https://app.example.com/';

const { parseAllowedOrigins } = await import('../src/lib/cors-origins.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

test('parseAllowedOrigins normalizes configured origins and rejects unsafe values', () => {
  assert.deepEqual(
    parseAllowedOrigins('http://localhost:5173, https://app.example.com/'),
    ['http://localhost:5173', 'https://app.example.com'],
  );
  assert.deepEqual(
    parseAllowedOrigins('http://localhost:5173,http://localhost:5173'),
    ['http://localhost:5173'],
  );

  for (const value of [
    '',
    '   ',
    '*',
    'http://localhost:5173,*',
    'not-a-url',
    'ftp://example.com',
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com/?a=1',
  ]) {
    assert.throws(() => parseAllowedOrigins(value), /CORS/, `expected "${value}" to be rejected`);
  }
});

test('CORS allows configured origins with credentials and strict methods/headers', async () => {
  const response = await fetch(`${base}/health`, {
    headers: { Origin: 'https://app.example.com' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.example.com');
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  assert.match(response.headers.get('vary') ?? '', /Origin/i);

  const preflight = await fetch(`${base}/memories`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5173',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Authorization, Content-Type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  const methods = preflight.headers.get('access-control-allow-methods') ?? '';
  for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    assert.match(methods, new RegExp(method));
  }
  const allowedHeaders = preflight.headers.get('access-control-allow-headers') ?? '';
  assert.match(allowedHeaders, /Authorization/i);
  assert.match(allowedHeaders, /Content-Type/i);
  assert.equal(allowedHeaders.includes('*'), false);

  // Non-browser clients without an Origin header are unaffected.
  const noOrigin = await fetch(`${base}/health`);
  assert.equal(noOrigin.status, 200);
  assert.equal(noOrigin.headers.get('access-control-allow-origin'), null);
});

test('CORS rejects unconfigured origins on simple and preflight requests', async () => {
  for (const [method, headers] of [
    ['GET', {}],
    [
      'OPTIONS',
      {
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization',
      },
    ],
    ['POST', { 'Content-Type': 'application/json' }],
  ]) {
    const response = await fetch(`${base}/memories`, {
      method,
      headers: { Origin: 'https://evil.example.com', ...headers },
    });
    assert.equal(response.status, 403, `${method} from a foreign origin must be rejected`);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(await response.json(), { error: 'Origin not allowed by CORS' });
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
