import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../lib/http-error.js';

/**
 * Tiny file-backed store used until Epic 02 (PostgreSQL + pgvector) lands.
 * It exposes the same async shape a real repository will have, so services do
 * not need to change when the database is introduced.
 *
 * Override the location with STORE_FILE=/absolute/path/db.json.
 */
const here = dirname(fileURLToPath(import.meta.url));
const storeFile = process.env.STORE_FILE
  ? resolve(process.env.STORE_FILE)
  : resolve(here, '../../data/db.json');

let cache = null;
let loading = null;
let writeQueue = Promise.resolve();

const emptyState = () => ({
  users: [],
  memories: [],
  authTokens: [],
  refreshTokens: [],
  categories: [],
  tags: [],
  mediaFiles: [],
  conversations: [],
  messages: [],
});

async function load() {
  if (cache) return cache;

  // Concurrent first reads must share one in-flight load. Otherwise each one
  // replaces `cache` with a fresh object and writes applied to the old object
  // are silently lost.
  if (!loading) {
    loading = (async () => {
      try {
        cache = JSON.parse(await readFile(storeFile, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        cache = emptyState();
      }

      cache.users ??= [];
      cache.memories ??= [];
      cache.categories ??= [];
      cache.tags ??= [];
      cache.mediaFiles ??= [];
      cache.authTokens ??= [];
      cache.refreshTokens ??= [];
      cache.conversations ??= [];
      cache.messages ??= [];
      return cache;
    })();
  }

  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** Case-insensitive name check used by the API's unique-name contract. */
function nameTaken(items, userId, name, exceptId) {
  const needle = name.toLowerCase();
  return items.some(
    (item) =>
      item.userId === userId && item.id !== exceptId && item.name.toLowerCase() === needle,
  );
}

/** Every owned row must point at an existing account (LM-221). */
function requireExistingOwner(state, userId) {
  if (
    typeof userId !== 'string' ||
    !userId ||
    !state.users.some((user) => user.id === userId)
  ) {
    throw new HttpError(400, 'A valid owner is required');
  }
  return userId;
}

/** Reject any update that tries to move a row to another account (LM-221). */
function assertOwnerUnchanged(patch, userId) {
  if (Object.prototype.hasOwnProperty.call(patch, 'userId') && patch.userId !== userId) {
    throw new HttpError(400, 'Ownership cannot be changed');
  }
  return patch;
}

/**
 * A memory may only link to a category and tags owned by the same account.
 * Runs inside the serialized write so a relation cannot be reassigned before
 * the check (LM-221).
 */
function assertRelationsOwned(state, userId, { categoryId, tagIds } = {}) {
  if (categoryId !== undefined && categoryId !== null) {
    const category = state.categories.find(
      (item) => item.id === categoryId && item.userId === userId,
    );
    if (!category) throw new HttpError(400, 'Category not found');
  }

  if (tagIds !== undefined) {
    for (const tagId of tagIds) {
      const tag = state.tags.find((item) => item.id === tagId && item.userId === userId);
      if (!tag) throw new HttpError(400, 'Tag not found');
    }
  }
}

async function persist() {
  await mkdir(dirname(storeFile), { recursive: true });
  const tmp = `${storeFile}.tmp`;
  await writeFile(tmp, JSON.stringify(cache, null, 2), 'utf8');
  await rename(tmp, storeFile);
}

/** Serialize writes so concurrent requests cannot clobber each other. */
function mutate(change) {
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      await load();
      const result = change(cache);
      await persist();
      return result;
    });
  return writeQueue;
}

async function read(select) {
  await load();
  return select(cache);
}

function emailMatches(user, email) {
  return String(user.email).toLowerCase() === email;
}

export const db = {
  findUserByEmail(email) {
    const needle = String(email ?? '').toLowerCase();
    return read((state) => state.users.find((user) => emailMatches(user, needle)) ?? null);
  },

  findUserById(id) {
    return read((state) => state.users.find((user) => user.id === id) ?? null);
  },

  /** Public user identities for maintenance/backfill scripts (no password hashes). */
  findUsers() {
    return read((state) => state.users.map(({ id, email }) => ({ id, email })));
  },

  createUser(user) {
    return mutate((state) => {
      // Uniqueness is checked inside the serialized write (case-insensitive,
      // matching the Prisma citext column) so concurrent registrations cannot
      // both create the same email address.
      const needle = String(user?.email ?? '').toLowerCase();
      if (!needle || state.users.some((existing) => emailMatches(existing, needle))) return null;
      state.users.push(user);
      return user;
    });
  },

  updateUser(id, patch) {
    return mutate((state) => {
      const user = state.users.find((item) => item.id === id);
      if (!user) return null;
      Object.assign(user, patch);
      return user;
    });
  },

  deleteUser(id) {
    return mutate((state) => {
      const index = state.users.findIndex((user) => user.id === id);
      if (index === -1) return false;
      state.users.splice(index, 1);
      state.memories = state.memories.filter((memory) => memory.userId !== id);
      state.authTokens = state.authTokens.filter((token) => token.userId !== id);
      state.refreshTokens = state.refreshTokens.filter((token) => token.userId !== id);
      state.categories = state.categories.filter((category) => category.userId !== id);
      state.tags = state.tags.filter((tag) => tag.userId !== id);
      state.mediaFiles = state.mediaFiles.filter((file) => file.userId !== id);
      const conversationIds = new Set(
        state.conversations.filter((c) => c.userId === id).map((c) => c.id),
      );
      state.conversations = state.conversations.filter((c) => c.userId !== id);
      state.messages = state.messages.filter((message) => !conversationIds.has(message.conversationId));
      return true;
    });
  },

  /* One-time tokens for email verification / password reset (LM-227). */
  createAuthToken(token) {
    return mutate((state) => {
      // Drop expired rows opportunistically so the file cannot grow forever.
      const now = new Date().toISOString();
      state.authTokens = state.authTokens.filter((item) => item.expiresAt > now);
      state.authTokens.push(token);
      return token;
    });
  },

  /**
   * Validate and burn a one-time token in a single serialized write. Reading and
   * deleting in separate steps would let two concurrent requests present the same
   * link and both succeed (the second reset would overwrite the first password).
   * Returns { status: 'ok' | 'invalid' | 'expired', token? }.
   */
  consumeAuthToken(tokenHash, type) {
    return mutate((state) => {
      const index = state.authTokens.findIndex(
        (token) => token.tokenHash === tokenHash && token.type === type,
      );
      if (index === -1) return { status: 'invalid' };

      const [token] = state.authTokens.splice(index, 1);
      if (token.expiresAt <= new Date().toISOString()) return { status: 'expired' };
      return { status: 'ok', token };
    });
  },

  findLatestAuthTokenForUser(userId, type) {
    return read((state) => {
      const matches = state.authTokens
        .filter((token) => token.userId === userId && token.type === type)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return matches[0] ?? null;
    });
  },

  deleteAuthTokensForUser(userId, type) {
    return mutate((state) => {
      const before = state.authTokens.length;
      state.authTokens = state.authTokens.filter(
        (token) => token.userId !== userId || (type && token.type !== type),
      );
      return before - state.authTokens.length;
    });
  },

  /* Rotating refresh tokens (LM-225). Raw tokens are never stored: only their
     SHA-256 hash, computed by lib/refresh-tokens.js before reaching the store. */
  createRefreshToken(record) {
    return mutate((state) => {
      state.refreshTokens.push(record);
      return { ...record };
    });
  },

  findRefreshTokenByHash(tokenHash) {
    return read(
      (state) => state.refreshTokens.find((token) => token.tokenHash === tokenHash) ?? null,
    );
  },

  /**
   * Rotate in one serialized write: find → validate → insert the successor →
   * revoke the presented token. Two concurrent requests carrying the same token
   * cannot both succeed — the second sees `revokedAt` and is reported as a
   * duplicate within the grace window, or as reuse afterwards. Reuse revokes
   * every still-active token in the family (theft response).
   */
  consumeRefreshToken(tokenHash, { now, next, graceMs = 0 }) {
    return mutate((state) => {
      const current = state.refreshTokens.find((token) => token.tokenHash === tokenHash);
      if (!current) return { status: 'invalid' };
      if (current.revokedAt) {
        // A second tab may replay a token that was rotated moments ago because
        // it read the old value before the first tab stored the successor. That
        // is a benign duplicate, not theft: leave the winner's successor alive.
        // Replays after the grace window still revoke the whole family.
        const successor = current.replacedById
          ? state.refreshTokens.find((token) => token.id === current.replacedById)
          : null;
        const withinGrace =
          successor &&
          !successor.revokedAt &&
          Date.parse(now) - Date.parse(current.revokedAt) <= graceMs;
        if (withinGrace) {
          return { status: 'duplicate' };
        }

        for (const token of state.refreshTokens) {
          if (token.familyId === current.familyId && !token.revokedAt) {
            token.revokedAt = now;
          }
        }
        return { status: 'reuse' };
      }
      if (current.expiresAt <= now) return { status: 'expired' };

      const nextRecord = {
        ...next,
        userId: current.userId,
        familyId: current.familyId,
        tokenVersion: current.tokenVersion,
      };
      state.refreshTokens.push(nextRecord);
      current.revokedAt = now;
      current.replacedById = nextRecord.id;

      return { status: 'ok', current: { ...current }, next: { ...nextRecord } };
    });
  },

  /** Logout: revoke the presented token's whole login chain. */
  revokeRefreshTokenFamilyForHash(tokenHash, now) {
    return mutate((state) => {
      const current = state.refreshTokens.find((token) => token.tokenHash === tokenHash);
      if (!current) return false;
      let revoked = 0;
      for (const token of state.refreshTokens) {
        if (token.familyId === current.familyId && !token.revokedAt) {
          token.revokedAt = now;
          revoked += 1;
        }
      }
      return revoked > 0;
    });
  },

  /** Password change/reset: invalidate every session belonging to the user. */
  revokeAllRefreshTokensForUser(userId, now) {
    return mutate((state) => {
      let revoked = 0;
      for (const token of state.refreshTokens) {
        if (token.userId === userId && !token.revokedAt) {
          token.revokedAt = now;
          revoked += 1;
        }
      }
      return revoked;
    });
  },

  deleteExpiredRefreshTokens(before) {
    return mutate((state) => {
      const beforeCount = state.refreshTokens.length;
      state.refreshTokens = state.refreshTokens.filter((token) => token.expiresAt > before);
      return beforeCount - state.refreshTokens.length;
    });
  },

  createMemory(memory) {
    return mutate((state) => {
      requireExistingOwner(state, memory.userId);
      assertRelationsOwned(state, memory.userId, memory);
      state.memories.push(memory);
      return memory;
    });
  },

  /** Ownership-aware read: a foreign or missing id is simply not found (LM-232). */
  findMemoryForUser(id, userId) {
    return read(
      (state) =>
        state.memories.find(
          (memory) => memory.id === id && memory.userId === userId,
        ) ?? null,
    );
  },

  updateMemory(id, userId, patch) {
    // Ownership is checked inside the serialized write, not in a separate read,
    // so the row cannot disappear (or change owner) between check and write.
    return mutate((state) => {
      const memory = state.memories.find(
        (item) => item.id === id && item.userId === userId,
      );
      if (!memory) return null;
      assertOwnerUnchanged(patch, userId);
      assertRelationsOwned(state, userId, patch);
      Object.assign(memory, patch);
      return memory;
    });
  },

  deleteMemory(id, userId) {
    return mutate((state) => {
      const index = state.memories.findIndex(
        (memory) => memory.id === id && memory.userId === userId,
      );
      if (index === -1) return false;
      state.memories.splice(index, 1);
      // Media rows cascade with their memory, mirroring the Prisma relation
      // and the private file directory removed by memory.service.js.
      state.mediaFiles = state.mediaFiles.filter(
        (file) => file.memoryId !== id || file.userId !== userId,
      );
      return true;
    });
  },

  /** Attach a validated media record to a memory the caller owns (LM-245). */
  createMediaFile(file) {
    return mutate((state) => {
      const memory = state.memories.find(
        (item) => item.id === file.memoryId && item.userId === file.userId,
      );
      if (!memory) return null;
      state.mediaFiles.push(file);
      return { ...file };
    });
  },

  listMediaByMemory(memoryId, userId) {
    return read((state) =>
      state.mediaFiles
        .filter((file) => file.memoryId === memoryId && file.userId === userId)
        // Stable sort: same-millisecond ties keep insertion order.
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((file) => ({ ...file })),
    );
  },

  /** Owner-scoped media read used by batch filters to avoid one read per memory (LM-283). */
  listMediaByUser(userId) {
    return read((state) =>
      state.mediaFiles
        .filter((file) => file.userId === userId)
        .map((file) => ({ ...file })),
    );
  },

  findMediaFileForUser(id, memoryId, userId) {
    return read((state) => {
      const file = state.mediaFiles.find(
        (item) => item.id === id && item.memoryId === memoryId && item.userId === userId,
      );
      return file ? { ...file } : null;
    });
  },

  countMediaByUser(userId) {
    return read((state) => state.mediaFiles.filter((file) => file.userId === userId).length);
  },

  deleteMediaFile(id, memoryId, userId) {
    return mutate((state) => {
      const index = state.mediaFiles.findIndex(
        (file) => file.id === id && file.memoryId === memoryId && file.userId === userId,
      );
      if (index === -1) return null;
      const [removed] = state.mediaFiles.splice(index, 1);
      return { ...removed };
    });
  },

  findCategoryForUser(id, userId) {
    return read(
      (state) =>
        state.categories.find(
          (category) => category.id === id && category.userId === userId,
        ) ?? null,
    );
  },

  findTagForUser(id, userId) {
    return read(
      (state) => state.tags.find((tag) => tag.id === id && tag.userId === userId) ?? null,
    );
  },

  listMemoriesByUser(userId) {
    return read((state) =>
      state.memories
        .filter((memory) => memory.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  },

  countMemoriesByUser(userId) {
    return read((state) => state.memories.filter((memory) => memory.userId === userId).length);
  },

  /** Flip the favorite flag on a memory the user owns. Null means "not found or not yours". */
  setMemoryFavorite(id, userId, isFavorite) {
    return mutate((state) => {
      const memory = state.memories.find((item) => item.id === id && item.userId === userId);
      if (!memory) return null;
      memory.isFavorite = isFavorite;
      memory.updatedAt = new Date().toISOString();
      return memory;
    });
  },

  listCategoriesByUser(userId) {
    return read((state) =>
      state.categories
        .filter((category) => category.userId === userId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  },

  findCategoryByName(userId, name) {
    const needle = name.toLowerCase();
    return read(
      (state) =>
        state.categories.find(
          (category) => category.userId === userId && category.name.toLowerCase() === needle,
        ) ?? null,
    );
  },

  createCategory(category) {
    return mutate((state) => {
      requireExistingOwner(state, category.userId);
      // Uniqueness is checked inside the serialized write: two concurrent
      // creates cannot both pass a check made before entering the queue.
      if (nameTaken(state.categories, category.userId, category.name)) return null;
      state.categories.push(category);
      return category;
    });
  },

  updateCategoryForUser(id, userId, patch) {
    return mutate((state) => {
      const category = state.categories.find(
        (item) => item.id === id && item.userId === userId,
      );
      if (!category) return null;
      assertOwnerUnchanged(patch, userId);
      if (patch.name !== undefined && nameTaken(state.categories, userId, patch.name, id)) {
        return { conflict: true };
      }
      Object.assign(category, patch);
      return category;
    });
  },

  /** Delete a category and detach it from the user's memories in one write. */
  deleteCategoryForUser(id, userId) {
    return mutate((state) => {
      const index = state.categories.findIndex(
        (item) => item.id === id && item.userId === userId,
      );
      if (index === -1) return false;

      state.categories.splice(index, 1);
      for (const memory of state.memories) {
        if (memory.userId === userId && memory.categoryId === id) {
          memory.categoryId = null;
        }
      }
      return true;
    });
  },

  listTagsByUser(userId) {
    return read((state) =>
      state.tags
        .filter((tag) => tag.userId === userId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  },

  findTagByName(userId, name) {
    const needle = name.toLowerCase();
    return read(
      (state) =>
        state.tags.find(
          (tag) => tag.userId === userId && tag.name.toLowerCase() === needle,
        ) ?? null,
    );
  },

  createTag(tag) {
    return mutate((state) => {
      requireExistingOwner(state, tag.userId);
      if (nameTaken(state.tags, tag.userId, tag.name)) return null;
      state.tags.push(tag);
      return tag;
    });
  },

  updateTagForUser(id, userId, patch) {
    return mutate((state) => {
      const tag = state.tags.find((item) => item.id === id && item.userId === userId);
      if (!tag) return null;
      assertOwnerUnchanged(patch, userId);
      if (patch.name !== undefined && nameTaken(state.tags, userId, patch.name, id)) {
        return { conflict: true };
      }
      Object.assign(tag, patch);
      return tag;
    });
  },

  /** Delete a tag and strip it from every memory that references it. */
  deleteTagForUser(id, userId) {
    return mutate((state) => {
      const index = state.tags.findIndex((item) => item.id === id && item.userId === userId);
      if (index === -1) return false;

      state.tags.splice(index, 1);
      for (const memory of state.memories) {
        if (memory.userId === userId && Array.isArray(memory.tagIds)) {
          memory.tagIds = memory.tagIds.filter((tagId) => tagId !== id);
        }
      }
      return true;
    });
  },

  /* AI conversations and messages (LM-260). Ownership is checked inside the
     serialized write for messages, so a conversation cannot be deleted between
     the check and the insert. */
  createConversation(conversation) {
    return mutate((state) => {
      state.conversations.push(conversation);
      return { ...conversation };
    });
  },

  listConversationsByUser(userId) {
    return read((state) =>
      state.conversations
        .filter((conversation) => conversation.userId === userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    );
  },

  findConversationForUser(id, userId) {
    return read(
      (state) =>
        state.conversations.find(
          (conversation) => conversation.id === id && conversation.userId === userId,
        ) ?? null,
    );
  },

  deleteConversationForUser(id, userId) {
    return mutate((state) => {
      const index = state.conversations.findIndex(
        (conversation) => conversation.id === id && conversation.userId === userId,
      );
      if (index === -1) return false;

      state.conversations.splice(index, 1);
      state.messages = state.messages.filter((message) => message.conversationId !== id);
      return true;
    });
  },

  /** Returns null when the conversation is missing or belongs to another user. */
  listMessagesForConversation(conversationId, userId) {
    return read((state) => {
      const conversation = state.conversations.find(
        (item) => item.id === conversationId && item.userId === userId,
      );
      if (!conversation) return null;
      return state.messages
        .filter((message) => message.conversationId === conversationId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
  },

  createMessageForConversation(conversationId, userId, message) {
    return mutate((state) => {
      const conversation = state.conversations.find(
        (item) => item.id === conversationId && item.userId === userId,
      );
      if (!conversation) return null;

      state.messages.push(message);
      conversation.updatedAt = new Date().toISOString();
      return { ...message };
    });
  },
};

/** Shape a user record for responses, never exposing the password hash. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    emailVerified: Boolean(user.emailVerified),
    // Consent state is read by the privacy controller from the sanitized req.user.
    aiTrainingConsent: Boolean(user.aiTrainingConsent),
    aiTrainingConsentAt: user.aiTrainingConsentAt ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
