import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { sanitizeSingleLineText } from '@life-memory/shared';
import { env } from '../config/env.js';
import { db, publicUser } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { sendPasswordResetEmail, sendVerificationEmail } from '../lib/mailer.js';
import {
  RESEND_COOLDOWN_MS,
  TOKEN_TYPES,
  expiresAt,
  generateToken,
  hashToken,
} from '../lib/one-time-tokens.js';
import { createRefreshTokenService } from '../lib/refresh-tokens.js';
import { issueTokens } from '../lib/tokens.js';
import { deleteAllUserEmbeddings } from './embedding.service.js';
import { discardUserMedia } from './media.service.js';

const SALT_ROUNDS = 10;
const now = () => new Date().toISOString();

const refreshTokens = createRefreshTokenService(db, {
  ttlMs: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
});

/** Every session start goes through here, so all refresh tokens are rotating. */
async function sessionFor(user) {
  // Opportunistic cleanup so expired/revoked rows cannot accumulate forever.
  await refreshTokens.deleteExpired();
  const refreshToken = await refreshTokens.issue(user);
  return {
    user: publicUser(user),
    tokens: issueTokens(user, refreshToken),
  };
}

/**
 * Handing the link back in the HTTP response is a local-development convenience
 * and nothing more: it requires an explicit DEV_MAIL_LINKS=true opt-in, a
 * non-production build and the console transport. Without it the link only
 * appears in the backend log. Never enabled in production (env.js rejects it).
 */
function devMailLinks() {
  return (
    env.NODE_ENV !== 'production' &&
    env.MAIL_TRANSPORT === 'console' &&
    env.DEV_MAIL_LINKS
  );
}

async function issueOneTimeToken(user, type) {
  const token = generateToken();
  await db.createAuthToken({
    id: randomUUID(),
    userId: user.id,
    type,
    tokenHash: hashToken(token),
    createdAt: now(),
    expiresAt: expiresAt(type),
  });
  return token;
}

async function withinCooldown(user, type) {
  const latest = await db.findLatestAuthTokenForUser(user.id, type);
  if (!latest) return false;
  return Date.now() - new Date(latest.createdAt).getTime() < RESEND_COOLDOWN_MS;
}

async function consumeToken(token, type) {
  const result = await db.consumeAuthToken(hashToken(token), type);

  if (result.status === 'expired') {
    throw new HttpError(400, 'This link has expired. Request a new one.');
  }
  if (result.status !== 'ok') {
    throw new HttpError(400, 'This link is invalid or has already been used');
  }

  return result.token;
}

/** Send (or resend) the verification email, respecting a small cooldown. */
async function sendVerification(user, { force = false } = {}) {
  if (user.emailVerified) {
    return { sent: false, alreadyVerified: true };
  }
  if (!force && (await withinCooldown(user, TOKEN_TYPES.VERIFY_EMAIL))) {
    return { sent: false, cooldown: true };
  }

  await db.deleteAuthTokensForUser(user.id, TOKEN_TYPES.VERIFY_EMAIL);
  const token = await issueOneTimeToken(user, TOKEN_TYPES.VERIFY_EMAIL);

  try {
    const { url } = await sendVerificationEmail(user, token);
    return { sent: true, ...(devMailLinks() ? { devUrl: url } : {}) };
  } catch (error) {
    console.error('[auth] could not send the verification email', error);
    return { sent: false, error: true };
  }
}

export async function register({ email, password, displayName }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await db.findUserByEmail(normalizedEmail);
  if (existing) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const timestamp = now();
  const user = await db.createUser({
    id: randomUUID(),
    email: normalizedEmail,
    passwordHash: await bcrypt.hash(password, SALT_ROUNDS),
    displayName: sanitizeSingleLineText(displayName || normalizedEmail.split('@')[0]).trim(),
    emailVerified: false,
    // AI training is opt-in; new accounts start with consent explicitly off (LM-280).
    aiTrainingConsent: false,
    aiTrainingConsentAt: null,
    tokenVersion: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  // A concurrent registration with the same email can win the race after the
  // pre-check; the store's atomic uniqueness check reports that as null.
  if (!user) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const session = await sessionFor(user);
  const verification = await sendVerification(user);

  return { ...session, verification };
}

export async function login({ email, password }) {
  const user = await db.findUserByEmail(email);
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;

  // Same message for unknown email and wrong password to avoid account probing.
  if (!valid) {
    throw new HttpError(401, 'Invalid email or password');
  }

  return sessionFor(user);
}

export async function refresh(refreshToken) {
  if (!refreshToken) {
    throw new HttpError(400, 'Refresh token is required');
  }

  // Rotation is atomic in the store. A replayed token is reported as reuse and
  // revokes the whole chain, so a stolen token cannot silently extend a session.
  const { user, token, expiresAt } = await refreshTokens.rotate(refreshToken);
  return {
    user: publicUser(user),
    tokens: {
      ...issueTokens(user, token),
      refreshTokenExpiresAt: expiresAt,
    },
  };
}

/** Logout revokes the whole login chain, not just the presented token. */
export async function logout(refreshToken) {
  await refreshTokens.revoke(refreshToken);
}

export function getProfile(user) {
  return publicUser(user);
}

export async function updateProfile(user, patch) {
  const safePatch = { ...patch };
  if (typeof safePatch.displayName === 'string') {
    safePatch.displayName = sanitizeSingleLineText(safePatch.displayName).trim();
  }
  const emailChanged = Boolean(safePatch.email && safePatch.email !== user.email);

  if (emailChanged) {
    const taken = await db.findUserByEmail(safePatch.email);
    if (taken) {
      throw new HttpError(409, 'That email is already in use');
    }
  }

  const updated = await db.updateUser(user.id, {
    ...safePatch,
    // A new address is unverified until the owner clicks the link we send below.
    ...(emailChanged ? { emailVerified: false } : {}),
    updatedAt: now(),
  });

  const verification = emailChanged ? await sendVerification(updated) : null;

  return {
    user: publicUser(updated),
    ...(verification ? { verification } : {}),
  };
}

export async function resendVerification(user) {
  return sendVerification(user);
}

export async function verifyEmail({ token }) {
  const record = await consumeToken(token, TOKEN_TYPES.VERIFY_EMAIL);
  const user = await db.findUserById(record.userId);
  if (!user) {
    throw new HttpError(400, 'This link is no longer valid');
  }

  const updated = await db.updateUser(user.id, {
    emailVerified: true,
    updatedAt: now(),
  });

  return publicUser(updated);
}

export async function requestPasswordReset({ email }) {
  const user = await db.findUserByEmail(email);

  if (user && !(await withinCooldown(user, TOKEN_TYPES.RESET_PASSWORD))) {
    await db.deleteAuthTokensForUser(user.id, TOKEN_TYPES.RESET_PASSWORD);
    const token = await issueOneTimeToken(user, TOKEN_TYPES.RESET_PASSWORD);

    try {
      await sendPasswordResetEmail(user, token);
    } catch (error) {
      // Stay silent: surfacing delivery errors would reveal that the account exists.
      console.error('[auth] could not send the password reset email', error);
    }
  }

  // The response is identical whether or not the account exists, and it never
  // carries the link: this endpoint is unauthenticated, so returning a reset URL
  // would hand anyone a working takeover link for any address they can reach.
  return {
    message: 'If an account exists for that email, a password reset link has been sent.',
  };
}

export async function resetPassword({ token, password }) {
  const record = await consumeToken(token, TOKEN_TYPES.RESET_PASSWORD);
  const user = await db.findUserById(record.userId);
  if (!user) {
    throw new HttpError(400, 'This link is no longer valid');
  }

  const updated = await db.updateUser(user.id, {
    passwordHash: await bcrypt.hash(password, SALT_ROUNDS),
    // Invalidate every existing access/refresh token.
    tokenVersion: (user.tokenVersion ?? 0) + 1,
    updatedAt: now(),
  });

  // The presented token was already burned atomically by consumeToken(); purge
  // any sibling reset links so only one recovery link can ever be live.
  await db.deleteAuthTokensForUser(user.id, TOKEN_TYPES.RESET_PASSWORD);

  // A password reset must also end every session that predates it.
  await refreshTokens.revokeAllForUser(user.id);

  // Sign the user straight back in with a brand new session.
  return sessionFor(updated);
}

export async function changePassword(user, { currentPassword, newPassword }) {
  // req.user is a sanitized identity; reload the stored row for the hash/version.
  const account = await db.findUserById(user.id);
  if (!account) {
    throw new HttpError(401, 'Session is no longer valid');
  }

  const valid = await bcrypt.compare(currentPassword, account.passwordHash);
  if (!valid) {
    throw new HttpError(400, 'Current password is incorrect');
  }

  const updated = await db.updateUser(account.id, {
    passwordHash: await bcrypt.hash(newPassword, SALT_ROUNDS),
    tokenVersion: (account.tokenVersion ?? 0) + 1,
    updatedAt: now(),
  });

  // tokenVersion kills old access tokens; revoke the refresh chains as well.
  await refreshTokens.revokeAllForUser(user.id);

  // Old access/refresh tokens are now invalid; hand back a fresh session.
  return sessionFor(updated);
}

export async function deleteAccount(user, { password }, dependencies = {}) {
  const {
    deleteEmbeddings = deleteAllUserEmbeddings,
    deleteUser = (id) => db.deleteUser(id),
    discardMedia = discardUserMedia,
  } = dependencies;
  const account = await db.findUserById(user.id);
  if (!account) {
    throw new HttpError(401, 'Session is no longer valid');
  }

  const valid = await bcrypt.compare(password, account.passwordHash);
  if (!valid) {
    throw new HttpError(400, 'Password is incorrect');
  }

  // Purge in dependency order: pgvector embeddings first (while the memory
  // rows still exist to identify them), then every owned store row, then the
  // private media files on disk. Fail closed: an embedding purge error aborts
  // deletion before rows or files are removed so the user can retry. Failures
  // are logged by code only so paths or provider payloads never reach the logs.
  try {
    const result = await deleteEmbeddings(account.id);
    if (!result.deleted && result.reason && result.reason !== 'DATABASE_URL not configured') {
      console.warn(`[life-memory] embedding purge skipped (${result.reason})`);
    }
  } catch (error) {
    console.warn(`[life-memory] embedding purge failed (${error?.code ?? error?.status ?? 'unknown'})`);
    throw new HttpError(503, 'Account deletion could not complete, please try again', {
      code: 'EMBEDDING_PURGE_FAILED',
    });
  }

  await deleteUser(account.id);
  await discardMedia(account.id);
  return { deleted: true };
}
