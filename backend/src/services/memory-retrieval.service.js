import { env } from '../config/env.js';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { buildAiContext } from './ai-privacy.service.js';
import { getAiProvider } from './ai-provider.service.js';
import { parseQuestionIntent, scoreDateMatch } from './query-intent.service.js';

/**
 * Semantic memory retrieval (LM-264).
 *
 * The candidate set is ALWAYS the signed-in user's memories passed through
 * buildAiContext(), so a forgotten filter cannot leak another account's rows.
 * With stored embeddings (LM-262) and semantic mode, ranking is a pgvector
 * cosine query scoped by user_id. Until then, deterministic term-overlap
 * scoring keeps the assistant useful without writing or faking embeddings.
 * This module only reads memory_embeddings; generation/backfill is LM-262.
 */

const STOPWORDS = new Set([
  'a', 'an', 'and', 'at', 'about', 'did', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'into', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'that',
  'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'who', 'with',
  'you', 'your',
]);

const MAX_CANDIDATES = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Only these options may be supplied by callers. Owner/tenant/metadata/vector
// overrides are rejected so a client can never widen the account boundary.
const ALLOWED_OPTIONS = new Set([
  'topK',
  'minSimilarity',
  'mode',
  'provider',
  'retriever',
  'categoryId',
  'tagIds',
  'intent',
]);
const MAX_TAG_FILTERS = 20;
const MAX_QUESTION_CHARS = 2000;
const RETRIEVAL_MODES = new Set(['lexical', 'semantic']);

function invalidRetrievalRequest() {
  return new HttpError(400, 'Invalid retrieval request');
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw invalidRetrievalRequest();
  }
  for (const key of Object.keys(options)) {
    if (!ALLOWED_OPTIONS.has(key)) throw invalidRetrievalRequest();
  }
  if (
    options.categoryId !== undefined &&
    (typeof options.categoryId !== 'string' || !UUID_PATTERN.test(options.categoryId))
  ) {
    throw invalidRetrievalRequest();
  }
  if (options.tagIds !== undefined) {
    if (
      !Array.isArray(options.tagIds) ||
      options.tagIds.length > MAX_TAG_FILTERS ||
      options.tagIds.some((tagId) => typeof tagId !== 'string' || !UUID_PATTERN.test(tagId))
    ) {
      throw invalidRetrievalRequest();
    }
  }
  if (
    options.topK !== undefined &&
    (!Number.isInteger(options.topK) || options.topK < 1 || options.topK > 20)
  ) {
    throw invalidRetrievalRequest();
  }
  if (
    options.minSimilarity !== undefined &&
    (typeof options.minSimilarity !== 'number' ||
      !Number.isFinite(options.minSimilarity) ||
      options.minSimilarity < 0 ||
      options.minSimilarity > 1)
  ) {
    throw invalidRetrievalRequest();
  }
  if (options.mode !== undefined && !RETRIEVAL_MODES.has(options.mode)) {
    throw invalidRetrievalRequest();
  }
  if (
    options.provider !== undefined &&
    (typeof options.provider !== 'object' || options.provider === null)
  ) {
    throw invalidRetrievalRequest();
  }
  if (
    options.retriever !== undefined &&
    (typeof options.retriever !== 'object' || options.retriever === null)
  ) {
    throw invalidRetrievalRequest();
  }
  if (
    options.intent !== undefined &&
    (typeof options.intent !== 'object' || options.intent === null || Array.isArray(options.intent))
  ) {
    throw invalidRetrievalRequest();
  }
  return options;
}

/**
 * Owned category/tag labels for lexical matching only. They never enter the
 * minimized memory object sent to an AI provider (LM-280).
 */
async function ownedLabelText(user, memories) {
  const categories = (await db.listCategoriesByUser(user.id)).filter(
    (category) => category && category.userId === user.id,
  );
  const tags = (await db.listTagsByUser(user.id)).filter((tag) => tag && tag.userId === user.id);
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]));
  return new Map(
    memories.map((memory) => [
      memory.id,
      [
        categoryNames.get(memory.categoryId) ?? '',
        ...(Array.isArray(memory.tagIds) ? memory.tagIds : []).map((tagId) => tagNames.get(tagId) ?? ''),
      ]
        .filter(Boolean)
        .join(' '),
    ]),
  );
}

/**
 * Apply owner-scoped category/tag filters before minimization. A foreign or
 * missing filter behaves like "no matches" and never confirms that another
 * account's category/tag exists.
 */
async function filterOwnedMemories(user, options) {
  let memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );

  if (options.categoryId) {
    const category = await db.findCategoryForUser(options.categoryId, user.id);
    if (!category || category.userId !== user.id) return [];
    memories = memories.filter((memory) => memory.categoryId === options.categoryId);
  }

  if (options.tagIds?.length) {
    const tagFilters = [...new Set(options.tagIds)];
    for (const tagId of tagFilters) {
      const tag = await db.findTagForUser(tagId, user.id);
      if (!tag || tag.userId !== user.id) return [];
    }
    memories = memories.filter(
      (memory) =>
        Array.isArray(memory.tagIds) && tagFilters.every((tagId) => memory.tagIds.includes(tagId)),
    );
  }

  return memories;
}

function tokens(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token));
}

/** Deterministic 0..1 overlap score; title matches count more than body matches. */
export function scoreLexical(question, memory, extraText = '') {
  const terms = new Set(tokens(question));
  if (terms.size === 0) return 0;

  const title = new Set(tokens(memory.title));
  const body = new Set(
    tokens([memory.description, memory.date, memory.location, extraText].join(' ')),
  );
  let weight = 0;
  for (const term of terms) {
    if (title.has(term)) weight += 1;
    else if (body.has(term)) weight += 0.6;
  }
  return Math.min(1, weight / terms.size);
}

/**
 * pgvector ranking adapter. Prisma is injected so the query can be exercised
 * with a fake client in tests and swapped in when the data layer moves to
 * PostgreSQL. It never writes embeddings (LM-262 owns that).
 */
export function createPgvectorRetriever(prisma) {
  return {
    async findCandidates({ userId, embedding, topK }) {
      const vector = `[${embedding.join(',')}]`;
      const rows = await prisma.$queryRaw`
        SELECT m.id AS "memoryId", 1 - (e.embedding <=> ${vector}::vector) AS score
        FROM memory_embeddings AS e
        JOIN memories AS m ON m.id = e.memory_id
        WHERE m.user_id = ${userId}::uuid
        ORDER BY e.embedding <=> ${vector}::vector
        LIMIT ${topK}
      `;
      return rows.map((row) => ({ memoryId: row.memoryId, score: Number(row.score) }));
    },
  };
}

/** Score the user's memories against a question and return ranked, minimized hits. */
export async function retrieveMemoriesForQuestion(user, question, options = {}) {
  if (!user?.id || typeof user.id !== 'string' || !user.id.trim()) {
    throw new HttpError(401, 'Authentication required');
  }
  if (typeof question !== 'string' || !question.trim()) {
    throw new HttpError(400, 'A question is required');
  }
  if (question.length > MAX_QUESTION_CHARS) {
    throw invalidRetrievalRequest();
  }
  validateOptions(options);

  // LM-263: extract owner-scoped dates, categories and keywords once, then use
  // the dates to boost lexical matches. Inferred labels are ranking signals,
  // never hard filters, so a memory without a category is not hidden.
  const intent = options.intent ?? (await parseQuestionIntent(user, question));
  const topK = options.topK ?? env.AI_RETRIEVAL_TOP_K;
  const minSimilarity = options.minSimilarity ?? env.AI_RETRIEVAL_MIN_SIMILARITY;
  const mode = options.mode ?? env.AI_RETRIEVAL_MODE;
  const provider = options.provider ?? getAiProvider();

  // Owner-scoped filters, ownership filter + field minimization happen before
  // any scoring, so foreign rows can never be ranked or sent to a provider.
  const ownedMemories = await filterOwnedMemories(user, options);
  const memories = buildAiContext(user, ownedMemories, {
    limit: MAX_CANDIDATES,
  });

  let scored;
  if (mode === 'semantic') {
    if (!options.retriever) {
      throw new HttpError(503, 'Semantic retrieval is not configured', {
        code: 'AI_RETRIEVAL_UNAVAILABLE',
      });
    }
    const embedding = await provider.embed(question);
    const candidates = await options.retriever.findCandidates({ userId: user.id, embedding, topK });
    const byId = new Map(memories.map((memory) => [memory.id, memory]));
    scored = candidates
      .filter((candidate) => byId.has(candidate.memoryId))
      .map((candidate) => ({
        memory: byId.get(candidate.memoryId),
        score: candidate.score,
        source: 'semantic',
      }));
  } else {
    const labels = await ownedLabelText(user, ownedMemories);
    scored = memories.map((memory) => {
      const lexical = scoreLexical(question, memory, labels.get(memory.id));
      const dateBoost = scoreDateMatch(memory, intent.dates) * 0.5;
      return {
        memory,
        score: Math.min(1, lexical + dateBoost),
        source: 'lexical',
      };
    });
  }

  return scored
    .filter((hit) => Number.isFinite(hit.score) && hit.score >= minSimilarity)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
