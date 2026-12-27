import { sanitizeSingleLineText } from '@life-memory/shared';
import { env } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { getAiProvider } from './ai-provider.service.js';
import { createPgvectorRetriever, scoreLexical } from './memory-retrieval.service.js';

/**
 * Memory search for the Explore screen (LM-258).
 *
 * Always owner-scoped: candidates come from db.listMemoriesByUser() re-filtered
 * by userId, and semantic candidates are intersected with that same set. Only
 * the question text is sent to the embedding provider; memory rows stay local.
 */

const MAX_SEMANTIC_CANDIDATES = 50;

function roundScore(score) {
  return Math.round(score * 100) / 100;
}

function memoryDay(memory) {
  return typeof memory?.date === 'string' && memory.date ? memory.date.slice(0, 10) : null;
}

async function ownedLabelText(user, memories) {
  const categories = await db.listCategoriesByUser(user.id);
  const tags = await db.listTagsByUser(user.id);
  const categoryNames = new Map(
    categories.filter((c) => c && c.userId === user.id).map((c) => [c.id, c.name]),
  );
  const tagNames = new Map(
    tags.filter((t) => t && t.userId === user.id).map((t) => [t.id, t.name]),
  );
  return new Map(
    memories.map((memory) => [
      memory.id,
      [
        categoryNames.get(memory.categoryId) ?? '',
        ...(Array.isArray(memory.tagIds) ? memory.tagIds : []).map((id) => tagNames.get(id) ?? ''),
      ]
        .filter(Boolean)
        .join(' '),
    ]),
  );
}

function compareNewest(a, b) {
  const da = memoryDay(a.memory);
  const dbDay = memoryDay(b.memory);
  if (da && dbDay && da !== dbDay) return dbDay.localeCompare(da);
  if (da && !dbDay) return -1;
  if (!da && dbDay) return 1;
  return String(b.memory.createdAt ?? '').localeCompare(String(a.memory.createdAt ?? ''));
}

function compareOldest(a, b) {
  const da = memoryDay(a.memory);
  const dbDay = memoryDay(b.memory);
  if (da && dbDay && da !== dbDay) return da.localeCompare(dbDay);
  if (da && !dbDay) return -1;
  if (!da && dbDay) return 1;
  return String(a.memory.createdAt ?? '').localeCompare(String(b.memory.createdAt ?? ''));
}

function compareTitle(a, b) {
  const diff = String(a.memory.title ?? '')
    .toLowerCase()
    .localeCompare(String(b.memory.title ?? '').toLowerCase());
  if (diff !== 0) return diff;
  return String(b.memory.createdAt ?? '').localeCompare(String(a.memory.createdAt ?? ''));
}

function toResult({ memory, score, source }) {
  return {
    id: memory.id,
    userId: memory.userId,
    title: memory.title,
    description: memory.description,
    date: memory.date,
    location: memory.location,
    categoryId: memory.categoryId,
    tagIds: memory.tagIds,
    isFavorite: memory.isFavorite,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: typeof score === 'number' ? roundScore(score) : null,
    source: source ?? null,
  };
}

export async function searchMemories(user, options = {}) {
  if (!user?.id || typeof user.id !== 'string' || !user.id.trim()) {
    throw new HttpError(401, 'Authentication required');
  }

  const q = typeof options.q === 'string' ? sanitizeSingleLineText(options.q).trim() : '';
  const mode = options.mode ?? env.AI_RETRIEVAL_MODE;
  const sort = options.sort ?? 'relevance';
  const page = options.page ?? 1;
  const limit = options.limit ?? 10;
  const tagFilters = [...new Set(Array.isArray(options.tagIds) ? options.tagIds : [])];

  const empty = { results: [], total: 0, page, limit, query: q, mode, sort };

  let memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );

  if (options.categoryId) {
    const category = await db.findCategoryForUser(options.categoryId, user.id);
    if (!category || category.userId !== user.id) return empty;
    memories = memories.filter((memory) => memory.categoryId === options.categoryId);
  }

  if (tagFilters.length) {
    for (const tagId of tagFilters) {
      const tag = await db.findTagForUser(tagId, user.id);
      if (!tag || tag.userId !== user.id) return empty;
    }
    memories = memories.filter(
      (memory) =>
        Array.isArray(memory.tagIds) && tagFilters.every((tagId) => memory.tagIds.includes(tagId)),
    );
  }

  if (options.dateFrom || options.dateTo) {
    memories = memories.filter((memory) => {
      const day = memoryDay(memory);
      if (!day) return false;
      if (options.dateFrom && day < options.dateFrom) return false;
      if (options.dateTo && day > options.dateTo) return false;
      return true;
    });
  }

  let hits;
  if (!q) {
    hits = memories.map((memory) => ({ memory, score: null, source: null }));
  } else if (mode === 'semantic') {
    const prisma = options.retriever ? null : getPrisma();
    const retriever = options.retriever ?? (prisma ? createPgvectorRetriever(prisma) : null);
    const provider = options.provider ?? getAiProvider();
    if (
      !retriever ||
      typeof retriever.findCandidates !== 'function' ||
      typeof provider?.embed !== 'function' ||
      provider.name === 'local-extractive'
    ) {
      throw new HttpError(503, 'Semantic search is not configured', {
        code: 'AI_RETRIEVAL_UNAVAILABLE',
      });
    }

    const embedding = await provider.embed(q);
    const candidates = await retriever.findCandidates({
      userId: user.id,
      embedding,
      topK: MAX_SEMANTIC_CANDIDATES,
    });
    const byId = new Map(memories.map((memory) => [memory.id, memory]));
    hits = (Array.isArray(candidates) ? candidates : [])
      .filter((candidate) => candidate && byId.has(candidate.memoryId))
      .map((candidate) => ({
        memory: byId.get(candidate.memoryId),
        score: candidate.score,
        source: 'semantic',
      }))
      .filter(
        (hit) =>
          Number.isFinite(hit.score) && hit.score >= env.AI_RETRIEVAL_MIN_SIMILARITY,
      );
  } else {
    const labels = await ownedLabelText(user, memories);
    hits = memories
      .map((memory) => ({
        memory,
        score: scoreLexical(q, memory, labels.get(memory.id)),
        source: 'lexical',
      }))
      .filter(
        (hit) =>
          Number.isFinite(hit.score) && hit.score >= env.AI_RETRIEVAL_MIN_SIMILARITY,
      );
  }

  hits.sort((a, b) => {
    let result;
    if (sort === 'newest') result = compareNewest(a, b);
    else if (sort === 'oldest') result = compareOldest(a, b);
    else if (sort === 'title') result = compareTitle(a, b);
    else if (q) result = (b.score ?? -Infinity) - (a.score ?? -Infinity);
    else result = compareNewest(a, b);
    return result !== 0 ? result : String(a.memory.id).localeCompare(String(b.memory.id));
  });

  const total = hits.length;
  const start = (page - 1) * limit;
  return {
    results: hits.slice(start, start + limit).map(toResult),
    total,
    page,
    limit,
    query: q,
    mode,
    sort,
  };
}
