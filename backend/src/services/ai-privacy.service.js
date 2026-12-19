import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

/**
 * AI data privacy policy (LM-280).
 *
 * LIFE MEMORY stores personal memories, so any future AI feature (embeddings,
 * retrieval, RAG or fine-tuning) must go through this module instead of reading
 * memories directly:
 *
 * - Answering a user request: only the authenticated owner's memories are
 *   allowed, and only the fields needed to answer the question are exposed.
 * - Model training: private memories may never be used unless the owner has
 *   given explicit, recorded consent (`aiTrainingConsent === true` plus the
 *   consent timestamp written by updateAiPrivacySettings).
 *
 * Every function fails closed: a missing identity throws 401 and anything that
 * cannot prove ownership is excluded or rejected before reaching an AI service.
 */
export const AI_PURPOSES = Object.freeze({
  ANSWER: 'answer',
  TRAINING: 'training',
});

/** The only memory fields an AI provider ever needs to answer a question. */
const CONTEXT_FIELDS = Object.freeze(['id', 'title', 'description', 'date', 'location']);

const MAX_CONTEXT_MEMORIES = 50;
const DEFAULT_CONTEXT_MEMORIES = 20;

const now = () => new Date().toISOString();

function requireUser(user) {
  if (!user?.id) {
    throw new HttpError(401, 'Authentication required');
  }
  return user;
}

/** Consent only counts when it was explicitly granted and timestamped. */
export function hasAiTrainingConsent(user) {
  return Boolean(user?.id && user.aiTrainingConsent === true && user.aiTrainingConsentAt);
}

/** Shape stored privacy fields for API responses; never expose other user data. */
export function getAiPrivacySettings(user) {
  requireUser(user);
  const consented = hasAiTrainingConsent(user);
  return {
    aiTrainingConsent: consented,
    aiTrainingConsentAt: consented ? user.aiTrainingConsentAt : null,
  };
}

/**
 * Record or withdraw explicit training consent. Re-sending the same value is
 * idempotent and keeps the original consent timestamp; withdrawing clears it so
 * a later re-opt-in records a fresh timestamp.
 */
export async function updateAiPrivacySettings(user, input) {
  requireUser(user);
  const consent = input?.aiTrainingConsent;
  if (typeof consent !== 'boolean') {
    throw new HttpError(400, 'aiTrainingConsent must be true or false');
  }

  const timestamp = now();
  const aiTrainingConsentAt =
    consent === true ? (hasAiTrainingConsent(user) ? user.aiTrainingConsentAt : timestamp) : null;

  const updated = await db.updateUser(user.id, {
    aiTrainingConsent: consent,
    aiTrainingConsentAt,
    updatedAt: timestamp,
  });
  if (!updated) {
    throw new HttpError(404, 'User not found');
  }

  return getAiPrivacySettings(updated);
}

function assertMemoryList(memories) {
  if (!Array.isArray(memories)) {
    throw new HttpError(400, 'Memories must be an array');
  }
  return memories;
}

function assertPurpose(purpose) {
  if (purpose !== AI_PURPOSES.ANSWER && purpose !== AI_PURPOSES.TRAINING) {
    throw new HttpError(400, 'Unsupported AI processing purpose');
  }
  return purpose;
}

/**
 * Runtime assertion for loaders that already return a single owner's rows.
 * Missing/foreign rows use the same 404 as the API ownership guard so callers
 * never learn whether another account's memory exists.
 */
export function assertMemoriesOwned(user, memories) {
  requireUser(user);
  for (const memory of assertMemoryList(memories)) {
    if (!memory || memory.userId !== user.id) {
      throw new HttpError(404, 'Not found', { code: 'NOT_FOUND' });
    }
  }
  return memories;
}

function minimizeMemory(memory) {
  const record = {};
  for (const field of CONTEXT_FIELDS) {
    record[field] = memory[field] ?? (field === 'description' ? '' : null);
  }
  return record;
}

/**
 * Build the only memory payload allowed to reach an AI provider.
 *
 * - Foreign rows are dropped even if an unscoped loader accidentally returned
 *   them, and the remaining rows are minimized to CONTEXT_FIELDS.
 * - Training datasets require explicit consent and throw 403 without it.
 */
export function selectMemoriesForAi(user, memories, { purpose = AI_PURPOSES.ANSWER } = {}) {
  requireUser(user);
  assertMemoryList(memories);
  assertPurpose(purpose);

  if (purpose === AI_PURPOSES.TRAINING && !hasAiTrainingConsent(user)) {
    throw new HttpError(
      403,
      'Explicit consent is required before memories can be used for AI training',
      { code: 'AI_TRAINING_CONSENT_REQUIRED' },
    );
  }

  return memories
    .filter((memory) => memory && memory.userId === user.id)
    .map(minimizeMemory);
}

/**
 * Prepare at most `limit` owned memories for one AI request. Use
 * `purpose: AI_PURPOSES.TRAINING` only in explicit training pipelines so the
 * consent gate is enforced on every path.
 */
export function buildAiContext(
  user,
  memories,
  { purpose = AI_PURPOSES.ANSWER, limit = DEFAULT_CONTEXT_MEMORIES } = {},
) {
  requireUser(user);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CONTEXT_MEMORIES) {
    throw new HttpError(400, `limit must be an integer between 1 and ${MAX_CONTEXT_MEMORIES}`);
  }

  return selectMemoriesForAi(user, memories, { purpose }).slice(0, limit);
}
