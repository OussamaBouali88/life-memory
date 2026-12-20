import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-lm-269-abcdef';
process.env.OPENAI_API_KEY = 'test-ai-secret-key-do-not-leak';
process.env.OPENAI_BASE_URL = 'https://ai.example.test/v1';
process.env.OPENAI_CHAT_MODEL = 'test-chat-model';
process.env.OPENAI_EMBEDDING_MODEL = 'test-embedding-model';
process.env.AI_TIMEOUT_MS = '5000';
process.env.AI_MAX_INPUT_CHARS = '200';

const { env } = await import('../src/config/env.js');
const { createLocalAiProvider, createOpenAiProvider, GROUNDING_SYSTEM_PROMPT } = await import(
  '../src/services/ai-provider.service.js'
);

function assertSafeError(error, status, message) {
  assert.equal(error?.name, 'HttpError');
  assert.equal(error?.status, status);
  assert.equal(error?.message, message);
  assert.equal(JSON.stringify(error).includes(process.env.OPENAI_API_KEY), false);
  assert.equal(JSON.stringify(error).includes('provider-secret-body'), false);
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('env validates provider hardening settings', () => {
  assert.equal(env.OPENAI_API_KEY, process.env.OPENAI_API_KEY);
  assert.equal(env.AI_TIMEOUT_MS, 5000);
  assert.equal(env.AI_MAX_INPUT_CHARS, 200);
});

test('OpenAI provider calls the server-side endpoint and returns only safe fields', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init });
    if (String(url).endsWith('/embeddings')) {
      return jsonResponse({
        model: 'test-embedding-model',
        provider_secret: 'should-not-leave-service',
        data: [{ embedding: [0.125, -0.5] }],
      });
    }
    return jsonResponse({
      provider_secret: 'should-not-leave-service',
      choices: [{ message: { role: 'assistant', content: 'Grounded answer' } }],
    });
  };
  const provider = createOpenAiProvider({ fetchImpl });

  assert.deepEqual(await provider.embed('a memory question'), [0.125, -0.5]);
  assert.equal(
    await provider.generateAnswer({
      question: 'Where did I go?',
      context: [{ title: 'Trip to Lisbon', description: 'River walk', date: null, location: 'Lisbon' }],
    }),
    'Grounded answer',
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://ai.example.test/v1/embeddings');
  assert.equal(requests[1].url, 'https://ai.example.test/v1/chat/completions');
  for (const request of requests) {
    assert.equal(request.init.method, 'POST');
    assert.equal(request.init.headers.Authorization, `Bearer ${process.env.OPENAI_API_KEY}`);
    assert.equal(request.init.headers['Content-Type'], 'application/json');
    assert.ok(request.init.signal instanceof AbortSignal);
  }
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    input: 'a memory question',
    model: 'test-embedding-model',
  });
  const chatBody = JSON.parse(requests[1].init.body);
  assert.equal(chatBody.model, 'test-chat-model');
  assert.equal(chatBody.messages[0].content, GROUNDING_SYSTEM_PROMPT);
  assert.match(chatBody.messages[1].content, /Trip to Lisbon/);
  assert.equal(JSON.stringify(await provider.embed('a memory question')).includes('secret'), false);
});

test('invalid inputs are rejected before contacting the provider', async () => {
  let calls = 0;
  const provider = createOpenAiProvider({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({});
    },
  });

  for (const input of [undefined, null, 42, '', '   ', 'x'.repeat(201)]) {
    await assert.rejects(
      () => provider.embed(input),
      (error) => {
        assertSafeError(error, 400, 'Invalid AI request');
        return true;
      },
    );
  }
  for (const input of [
    undefined,
    null,
    {},
    { question: '', context: [] },
    { question: 42, context: [] },
    { question: 'x'.repeat(201), context: [] },
    { question: 'hello', context: 'not-an-array' },
    { question: 'hello', context: [{ title: 42 }] },
    { question: 'hello', context: [{ description: 'missing title' }] },
    {
      question: 'hello',
      context: Array.from({ length: 51 }, () => ({ title: 'Memory' })),
    },
  ]) {
    await assert.rejects(
      () => provider.generateAnswer(input),
      (error) => {
        assertSafeError(error, 400, 'Invalid AI request');
        return true;
      },
    );
  }

  const local = createLocalAiProvider();
  await assert.rejects(
    () => local.embed('x'.repeat(201)),
    (error) => error?.status === 400 && error.message === 'Invalid AI request',
  );
  await assert.rejects(
    () => local.generateAnswer({ question: 'hello', context: 'nope' }),
    (error) => error?.status === 400 && error.message === 'Invalid AI request',
  );
  assert.equal(calls, 0);
});

test('provider failures, malformed payloads and timeouts map to safe errors', async () => {
  const provider = createOpenAiProvider({
    fetchImpl: async () => jsonResponse({ error: { message: `provider-secret-body ${process.env.OPENAI_API_KEY}` } }, 401),
  });
  await assert.rejects(
    () => provider.generateAnswer({ question: 'hi', context: [] }),
    (error) => {
      assertSafeError(error, 502, 'AI provider request failed');
      return true;
    },
  );

  const rateLimited = createOpenAiProvider({
    fetchImpl: async () => jsonResponse({ error: { message: 'provider-secret-body' } }, 429),
  });
  await assert.rejects(
    () => rateLimited.embed('hello'),
    (error) => {
      assertSafeError(error, 429, 'AI provider rate limit exceeded');
      return true;
    },
  );

  for (const response of [
    { ok: true, status: 200, json: async () => { throw new Error('provider-secret-body'); } },
    jsonResponse({ data: [] }),
    jsonResponse({ data: [{ embedding: [] }] }),
    jsonResponse({ data: [{ embedding: ['not-a-number'] }] }),
  ]) {
    const malformed = createOpenAiProvider({ fetchImpl: async () => response });
    await assert.rejects(
      () => malformed.embed('hello'),
      (error) => {
        assertSafeError(error, 502, 'Invalid AI provider response');
        return true;
      },
    );
  }

  const network = createOpenAiProvider({
    fetchImpl: async () => {
      throw new TypeError(`fetch failed with ${process.env.OPENAI_API_KEY}`);
    },
  });
  await assert.rejects(
    () => network.embed('hello'),
    (error) => {
      assertSafeError(error, 502, 'AI provider request failed');
      return true;
    },
  );

  const aborted = createOpenAiProvider({
    timeoutMs: 20,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  });
  await assert.rejects(
    () => aborted.embed('hello'),
    (error) => {
      assertSafeError(error, 504, 'AI provider timed out');
      return true;
    },
  );
});

test('provider configuration fails closed without leaking credentials', async () => {
  for (const config of [
    { apiKey: '' },
    { apiKey: '   ' },
    { apiKey: 'key', baseUrl: 'not-a-url' },
    { apiKey: 'key', baseUrl: 'file:///etc/passwd' },
  ]) {
    assert.throws(
      () => createOpenAiProvider(config),
      (error) =>
        error?.status === 503 &&
        error?.message === 'AI provider is not configured' &&
        !JSON.stringify(error).includes('file:///'),
    );
  }
});

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full)));
    else files.push(full);
  }
  return files;
}

test('AI credentials and provider URLs never appear in frontend code or env examples', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const frontendEnv = await readFile(join(root, 'frontend/.env.example'), 'utf8');
  assert.equal(/OPENAI_API_KEY|AI_BASE_URL/i.test(frontendEnv), false);

  const frontendFiles = await listFiles(join(root, 'frontend/src'));
  for (const file of frontendFiles) {
    const content = await readFile(file, 'utf8');
    assert.equal(
      /OPENAI_API_KEY|OPENAI_BASE_URL|api\.openai\.com/i.test(content),
      false,
      `${file} must not reference AI credentials or provider endpoints`,
    );
  }

  const backendExample = await readFile(join(root, 'backend/.env.example'), 'utf8');
  assert.equal(/sk-[A-Za-z0-9]{16,}/.test(backendExample), false);
  assert.match(backendExample, /# OPENAI_API_KEY=replace-with/);
  assert.match(backendExample, /SERVER-SIDE ONLY/);
});
