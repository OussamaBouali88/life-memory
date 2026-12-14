import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from './http-error.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Match the existing JWT refresh lifetime unless overridden in env. */
export const REFRESH_TOKEN_TTL_MS = 7 * DAY_MS;

export function generateRefreshToken() {
  return randomBytes(48).toString('base64url');
}

/** Refresh tokens are stored as hashes, never in clear text. */
export function hashRefreshToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Refresh-token lifecycle (LM-225).
 *
 * The stateless JWT refresh token is replaced by an opaque, single-use token
 * stored in the JSON store. Each login opens a family; rotation revokes the
 * presented token and issues a successor in the same family. Replaying a token
 * that was already rotated is treated as theft and revokes the whole family.
 *
 * `db` is injected so the logic can be unit-tested without an HTTP server.
 */
export function createRefreshTokenService(
  db,
  { now = () => new Date(), ttlMs = REFRESH_TOKEN_TTL_MS } = {},
) {
  const timestamp = () => now().toISOString();
  const expiresAt = () => new Date(now().getTime() + ttlMs).toISOString();

  function newRecord(userId, token, familyId = randomUUID()) {
    return {
      id: randomUUID(),
      userId,
      familyId,
      tokenHash: hashRefreshToken(token),
      createdAt: timestamp(),
      expiresAt: expiresAt(),
      revokedAt: null,
      replacedById: null,
    };
  }

  return {
    /** Start a new login chain (used by register/login/re-auth). */
    async issue(user, meta = {}) {
      const token = generateRefreshToken();
      await db.createRefreshToken({ ...newRecord(user.id, token), ...meta });
      return token;
    },

    /** Rotate a token. The store does read+write atomically. */
    async rotate(refreshToken, meta = {}) {
      const nextToken = generateRefreshToken();
      const result = await db.consumeRefreshToken(hashRefreshToken(refreshToken), {
        now: timestamp(),
        next: { ...newRecord(null, nextToken), ...meta },
      });

      if (result.status === 'reuse') {
        throw new HttpError(
          401,
          'Refresh token reuse detected; all sessions in this chain were revoked',
          { code: 'TOKEN_REUSE_DETECTED' },
        );
      }
      if (result.status === 'expired') {
        throw new HttpError(401, 'Refresh token expired', { code: 'REFRESH_TOKEN_EXPIRED' });
      }
      if (result.status === 'invalid') {
        throw new HttpError(401, 'Invalid refresh token', { code: 'INVALID_REFRESH_TOKEN' });
      }

      const user = await db.findUserById(result.current.userId);
      if (!user) {
        throw new HttpError(401, 'Invalid refresh token', { code: 'INVALID_REFRESH_TOKEN' });
      }

      return { user, token: nextToken, expiresAt: result.next.expiresAt };
    },

    /** Logout: revoke the family behind the presented token. */
    async revoke(refreshToken) {
      if (!refreshToken) return false;
      return db.revokeRefreshTokenFamilyForHash(hashRefreshToken(refreshToken), timestamp());
    },

    /** Password change/reset: every old session dies. */
    async revokeAllForUser(userId) {
      return db.revokeAllRefreshTokensForUser(userId, timestamp());
    },

    async deleteExpired() {
      return db.deleteExpiredRefreshTokens(timestamp());
    },
  };
}
