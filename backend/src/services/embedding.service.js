import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { getAiProvider } from './ai-provider.service.js';

/** Build the text an embedding represents, from privacy-minimized fields only. */
export function buildEmbeddingText(memory, labels = {}) {
  const tagNames = Array.isArray(labels.tagNames) ? labels.tagNames : [];
  return [
    memory?.title,
    memory?.description,
    memory?.date,
    memory?.location,
    labels.categoryName,
    tagNames.join(' '),
  ]
    .filter(Boolean)
    .join('\n');
}

async function labelsForMemory(memory) {
  const category = memory.categoryId
    ? await db.findCategoryForUser(memory.categoryId, memory.userId)
    : null;
  const tags = await Promise.all(
    (Array.isArray(memory.tagIds) ? memory.tagIds : []).map((tagId) =>
      db.findTagForUser(tagId, memory.userId),
    ),
  );
  return {
    categoryName: category?.name,
    tagNames: tags.filter(Boolean).map((tag) => tag.name),
  };
}

function assertVector(vector, dimensions) {
  if (
    !Array.isArray(vector) ||
    vector.length !== dimensions ||
    !vector.every((value) => typeof value === 'number' && Number.isFinite(value))
  ) {
    throw new HttpError(502, 'Invalid embedding returned by AI provider', {
      code: 'EMBEDDING_INVALID',
    });
  }
  return vector;
}

/**
 * Upsert one embedding into `memory_embeddings`. The INSERT reads the memory
 * from `memories` with an owner predicate, so a crafted id cannot attach a
 * vector to another account's memory.
 */
export async function storeEmbedding(memory, { vector, model, prisma, dimensions = env.AI_EMBEDDING_DIMENSIONS } = {}) {
  assertVector(vector, dimensions);
  if (!prisma || typeof prisma.$executeRaw !== 'function') {
    throw new HttpError(503, 'Database is not configured', { code: 'DATABASE_UNAVAILABLE' });
  }

  const literal = `[${vector.join(',')}]`;
  const affected = await prisma.$executeRaw`
    INSERT INTO "memory_embeddings" ("id", "memory_id", "embedding", "model", "created_at", "updated_at")
    SELECT ${randomUUID()}::uuid, m."id", ${literal}::vector, ${model}, now(), now()
    FROM "memories" m
    WHERE m."id" = ${memory.id}::uuid AND m."user_id" = ${memory.userId}::uuid
    ON CONFLICT ("memory_id") DO UPDATE
      SET "embedding" = EXCLUDED."embedding",
          "model" = EXCLUDED."model",
          "updated_at" = now()
  `;

  return { stored: affected > 0, dimensions: vector.length, model };
}

/**
 * Remove every pgvector embedding belonging to the account's memories before
 * the account rows are purged (LM-279). Best-effort when no DATABASE_URL is
 * configured, matching the other embedding helpers.
 */
export async function deleteAllUserEmbeddings(userId, options = {}) {
  const prisma = options.prisma ?? getPrisma();
  if (!prisma) return { deleted: 0, reason: 'DATABASE_URL not configured' };

  const affected = await prisma.$executeRaw`
    DELETE FROM "memory_embeddings" e
      USING "memories" m
      WHERE e."memory_id" = m."id"
        AND m."user_id" = ${userId}::uuid
  `;
  return { deleted: affected };
}

/** Remove an embedding before its memory is deleted (owner-scoped). */
export async function deleteStoredEmbedding(memoryId, userId, options = {}) {
  const prisma = options.prisma ?? getPrisma();
  if (!prisma) return { deleted: false, reason: 'DATABASE_URL not configured' };

  const affected = await prisma.$executeRaw`
    DELETE FROM "memory_embeddings" e
    USING "memories" m
    WHERE e."memory_id" = m."id"
      AND e."memory_id" = ${memoryId}::uuid
      AND m."user_id" = ${userId}::uuid
  `;
  return { deleted: affected > 0 };
}

/**
 * Generate the embedding server-side and persist it. With no DATABASE_URL this
 * is a no-op so local development and the JSON-store test suite are unaffected.
 * Dimension mismatches (e.g. the offline 64-dim fallback vs vector(1536)) are
 * skipped rather than written into a pgvector column of the wrong size.
 */
export async function embedAndStoreMemory(memory, options = {}) {
  const prisma = options.prisma ?? getPrisma();
  if (!prisma) return { stored: false, reason: 'DATABASE_URL not configured' };

  const provider = options.provider ?? getAiProvider();
  const labels = options.labels ?? (await labelsForMemory(memory));
  const vector = await provider.embed(buildEmbeddingText(memory, labels));
  const dimensions = options.dimensions ?? env.AI_EMBEDDING_DIMENSIONS;

  if (vector.length !== dimensions) {
    return { stored: false, reason: `embedding has ${vector.length} dimensions, expected ${dimensions}` };
  }

  const model =
    options.model ??
    (provider.name === 'openai' ? env.OPENAI_EMBEDDING_MODEL : `${provider.name}-${dimensions}`);
  return storeEmbedding(memory, { vector, model, prisma, dimensions });
}
