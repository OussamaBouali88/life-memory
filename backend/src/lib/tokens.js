import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/**
 * In development we fall back to a local-only secret so the API can run without
 * a backend/.env. Production refuses to boot without JWT_SECRET (see config/env.js).
 */
const secret = env.JWT_SECRET ?? 'life-memory-development-only-secret-change-me';

export const ACCESS_TOKEN_TTL = '15m';

const basePayload = (user, type) => ({
  sub: user.id,
  email: user.email,
  ver: user.tokenVersion ?? 0,
  type,
});

export function signAccessToken(user) {
  return jwt.sign(basePayload(user, 'access'), secret, { expiresIn: ACCESS_TOKEN_TTL });
}

/** Verify a token and make sure it is of the expected kind. */
export function verifyToken(token, type) {
  const payload = jwt.verify(token, secret);
  if (payload.type !== type) {
    throw new Error(`Expected a ${type} token`);
  }
  return payload;
}

/**
 * Build a session payload. The refresh token is now an opaque, single-use value
 * issued by lib/refresh-tokens.js (LM-225), never a long-lived JWT.
 */
export function issueTokens(user, refreshToken) {
  return {
    accessToken: signAccessToken(user),
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: 15 * 60,
  };
}
