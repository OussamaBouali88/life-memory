import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Isolate this suite's store and force the offline provider before importing
// modules that read env at load time.
const dir = await mkdtemp(join(tmpdir(), 'lm-rag-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-rag-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_TOP_K = '5';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { HttpError } = await import('../src/lib/http-error.js');
const { default: app } = await import('../src/app.js');
const {
  buildGroundedPrompt,
  createLocalAiProvider,
  createOpenAiProvider,
  GROUNDING_SYSTEM_PROMPT,
} = await import('../src/services/ai-provider.service.js');
const {
  createPgvectorRetriever,
  retrieveMemoriesForQuestion,
  scoreLexical,
} = await import('../src/services/memory-retrieval.service.js');
const { answerQuestion, NO_MATCH_ANSWER } = await import('../src/services/rag.service.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function makeMemory(userId, title, description) {
  const timestamp = new Date().toISOString();
  return db.createMemory({
    id: randomUUID(),
    userId,
    title,
    description,
    date: '2024-07-14T00:00:00.000Z',
    location: 'Lisbon',
    categoryId: null,
    tagIds: [],
    isFavorite: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function countingProvider(answer = 'Grounded answer') {
  const calls = { embeddings: 0, answers: 0, contexts: [] };
  return {
    calls,
    name: 'test-provider',
    async embed() {
      calls.embeddings += 1;
      return [1, 0, 0];
    },
    async generateAnswer({ question, context }) {
      calls.answers += 1;
      calls.contexts.push({ question, context });
      return answer;
    },
  };
}

test('lexical scoring prefers title matches and ignores stop words', () => {
  const memory = { title: 'Trip to Lisbon', description: 'Walked by the river', location: 'Lisbon' };
  const strong = scoreLexical('Where did I go in Lisbon?', memory);
  const weak = scoreLexical('Tell me a story about nothing relevant', memory);
  assert.ok(strong > weak);
  assert.equal(scoreLexical('the a an', memory), 0);
});

test('retrieval is owner-scoped, minimized, ranked and capped', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const good = await makeMemory(alice.id, 'Trip to Lisbon', 'Walked by the river in Lisbon');
  const partial = await makeMemory(alice.id, 'Dinner in Porto', 'Ate seafood');
  await makeMemory(bob.id, 'Private Lisbon secret', 'Bob only');

  const provider = countingProvider();
  const hits = await retrieveMemoriesForQuestion(alice, 'Lisboa Lisbon trip', {
    provider,
    topK: 1,
    minSimilarity: 0.1,
  });

  assert.equal(provider.calls.embeddings, 0);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].memory.id, good.id);
  assert.equal(hits[0].memory.title, 'Trip to Lisbon');
  assert.deepEqual(Object.keys(hits[0].memory).sort(), [
    'date', 'description', 'id', 'location', 'title',
  ]);
  assert.equal(hits[0].source, 'lexical');
  assert.ok(hits[0].score > 0);
  assert.ok(scoreLexical('Lisboa Lisbon trip', partial) < hits[0].score);
});

test('no matching memory short-circuits the chat provider', async () => {
  const user = await makeUser('nomatch');
  await makeMemory(user.id, 'Dinner in Porto', 'Ate seafood');
  const provider = countingProvider();

  const result = await answerQuestion(user, 'completely unrelated quantum gardening', {
    provider,
  });

  assert.equal(provider.calls.answers, 0);
  assert.equal(result.answer, NO_MATCH_ANSWER);
  assert.deepEqual(result.sources, []);
  assert.equal(result.matched, false);
  assert.equal(result.model, null);
});

test('answer context contains only minimized memories of the asking user', async () => {
  const alice = await makeUser('context-alice');
  const bob = await makeUser('context-bob');
  await makeMemory(alice.id, 'Trip to Lisbon', 'Walked by the river');
  await makeMemory(bob.id, 'Foreign Lisbon memory', 'Must never be sent');

  const provider = countingProvider('I found a trip to Lisbon.');
  const result = await answerQuestion(alice, 'Lisbon trip', { provider });

  assert.equal(result.matched, true);
  assert.equal(result.answer, 'I found a trip to Lisbon.');
  assert.equal(provider.calls.answers, 1);
  const { question, context } = provider.calls.contexts[0];
  assert.equal(question, 'Lisbon trip');
  assert.equal(context.length, 1);
  assert.deepEqual(Object.keys(context[0]).sort(), [
    'date', 'description', 'id', 'location', 'title',
  ]);
  assert.ok(!JSON.stringify(context).includes('Foreign'));
  assert.ok(!JSON.stringify(context).includes('userId'));
});

test('grounded prompt includes the rule and only the supplied context', () => {
  const prompt = buildGroundedPrompt('Where did I go?', [
    { id: 'm1', title: 'Trip to Lisbon', description: 'River walk', date: null, location: 'Lisbon' },
  ]);
  assert.match(prompt, /question/i);
  assert.match(prompt, /Trip to Lisbon/);
  assert.match(GROUNDING_SYSTEM_PROMPT, /Never invent/i);
});

test('OpenAI provider sends bearer auth, configured model and grounding messages', async () => {
  const requests = [];
  const fakeFetch = async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith('/embeddings')) {
      return { ok: true, json: async () => ({ data: [{ embedding: [0.1, 0.2] }] }) };
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Grounded answer' } }] }),
    };
  };
  const provider = createOpenAiProvider({
    apiKey: 'test-key',
    baseUrl: 'https://api.openai.com/v1',
    embeddingModel: 'text-embedding-3-small',
    chatModel: 'gpt-4o-mini',
    fetchImpl: fakeFetch,
  });

  assert.deepEqual(await provider.embed('a question'), [0.1, 0.2]);
  assert.equal(
    await provider.generateAnswer({
      question: 'a question',
      context: [{ title: 'Memory', description: 'Detail', date: null, location: null }],
    }),
    'Grounded answer',
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://api.openai.com/v1/embeddings');
  assert.equal(requests[1].url, 'https://api.openai.com/v1/chat/completions');
  for (const request of requests) {
    assert.equal(request.init.headers.Authorization, 'Bearer test-key');
    assert.equal(request.init.headers['Content-Type'], 'application/json');
  }
  const embeddingBody = JSON.parse(requests[0].init.body);
  assert.equal(embeddingBody.input, 'a question');
  assert.equal(embeddingBody.model, 'text-embedding-3-small');
  const chatBody = JSON.parse(requests[1].init.body);
  assert.equal(chatBody.model, 'gpt-4o-mini');
  assert.equal(chatBody.messages[0].content, GROUNDING_SYSTEM_PROMPT);
  assert.match(chatBody.messages[1].content, /Memory/);
});

test('OpenAI provider surfaces upstream failures as safe errors', async () => {
  const provider = createOpenAiProvider({
    apiKey: 'test-key',
    fetchImpl: async () => ({ ok: false, status: 429 }),
  });
  await assert.rejects(
    () => provider.embed('question'),
    (error) => error instanceof HttpError && error.status === 429,
  );

  const failing = createOpenAiProvider({
    apiKey: 'test-key',
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });
  await assert.rejects(
    () => failing.embed('question'),
    (error) => error instanceof HttpError && error.status === 502,
  );
});

test('pgvector retriever scopes the query by user and filters foreign candidates', async () => {
  const alice = await makeUser('pg-alice');
  const owned = await makeMemory(alice.id, 'Trip to Lisbon', 'River walk');
  let sql = '';
  let params = [];
  const prisma = {
    $queryRaw(strings, ...values) {
      sql = strings.join('?');
      params = values;
      return Promise.resolve([
        { memoryId: owned.id, score: 0.91 },
        { memoryId: randomUUID(), score: 0.99 },
      ]);
    },
  };
  const retriever = createPgvectorRetriever(prisma);
  const provider = countingProvider();

  const hits = await retrieveMemoriesForQuestion(alice, 'Lisbon', {
    mode: 'semantic',
    provider,
    retriever,
    topK: 5,
    minSimilarity: 0.5,
  });

  assert.equal(provider.calls.embeddings, 1);
  assert.match(sql, /memory_embeddings/);
  assert.match(sql, /m\.user_id = \?::uuid/);
  assert.match(sql, /<=> \?::vector/);
  assert.match(sql, /LIMIT \?/);
  assert.equal(params[1], alice.id);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].memory.id, owned.id);
  assert.equal(hits[0].score, 0.91);
  assert.equal(hits[0].source, 'semantic');
});

test('semantic mode without a retriever fails closed', async () => {
  const user = await makeUser('no-retriever');
  await assert.rejects(
    () => retrieveMemoriesForQuestion(user, 'anything', { mode: 'semantic', provider: countingProvider() }),
    (error) => error instanceof HttpError && error.status === 503,
  );
});

test('HTTP: sending a message returns and persists a grounded assistant reply', async () => {
  const alice = await makeUser('http-alice');
  const bob = await makeUser('http-bob');
  const token = signAccessToken(alice);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  await makeMemory(alice.id, 'Trip to Lisbon', 'Walked by the river in Lisbon');

  const created = await fetch(`${base}/conversations`, {
    method: 'POST', headers, body: JSON.stringify({ title: 'RAG test' }),
  });
  const { conversation } = await created.json();
  const id = conversation.id;

  const sent = await fetch(`${base}/conversations/${id}/messages`, {
    method: 'POST', headers, body: JSON.stringify({ content: 'Lisbon trip' }),
  });
  assert.equal(sent.status, 201);
  const body = await sent.json();
  assert.equal(body.message.role, 'user');
  assert.equal(body.reply.role, 'assistant');
  assert.equal(body.reply.matched, true);
  assert.ok(body.reply.content.length > 0);
  assert.ok(body.reply.sources.length >= 1);
  assert.equal(body.reply.sources[0].title, 'Trip to Lisbon');
  assert.equal(body.reply.matched, true);

  const thread = await fetch(`${base}/conversations/${id}/messages`, { headers });
  const { messages } = await thread.json();
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(messages[1].content, body.reply.content);

  const foreign = await fetch(`${base}/conversations/${id}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signAccessToken(bob)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'Let me in' }),
  });
  assert.equal(foreign.status, 404);
});

test('HTTP: a no-match reply is explicit and carries no sources', async () => {
  const user = await makeUser('http-nomatch');
  const token = signAccessToken(user);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const created = await fetch(`${base}/conversations`, {
    method: 'POST', headers, body: JSON.stringify({}),
  });
  const { conversation } = await created.json();

  const sent = await fetch(`${base}/conversations/${conversation.id}/messages`, {
    method: 'POST', headers, body: JSON.stringify({ content: 'quantum gardening on Mars' }),
  });
  assert.equal(sent.status, 201);
  const { reply } = await sent.json();
  assert.equal(reply.matched, false);
  assert.equal(reply.answer, undefined);
  assert.equal(reply.content, NO_MATCH_ANSWER);
  assert.deepEqual(reply.sources, []);
});

test('local provider answers are extractive and contain no invented text', async () => {
  const provider = createLocalAiProvider();
  const answer = await provider.generateAnswer({
    question: 'Where did I go?',
    context: [{ title: 'Trip to Lisbon', description: 'River walk', date: null, location: 'Lisbon' }],
  });
  assert.match(answer, /Trip to Lisbon/);
  assert.match(answer, /River walk/);
  assert.doesNotMatch(answer, /Paris/);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
