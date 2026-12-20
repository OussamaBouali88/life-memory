import { env } from '../config/env.js';

export const REFRESH_COOKIE_NAME = 'lm_refresh_token';
const REFRESH_COOKIE_PATH = '/api/auth';

/** Cookie max-age follows the configured refresh-token lifetime (LM-224). */
export function refreshCookieMaxAgeMs() {
  return env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;
}

/** Cookie options for the httpOnly refresh token (LM-224). */
export function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: refreshCookieMaxAgeMs(),
  };
}

export function setRefreshCookie(res, token) {
  res.cookie(REFRESH_COOKIE_NAME, token, refreshCookieOptions());
}

export function clearRefreshCookie(res) {
  const { maxAge: _maxAge, ...options } = refreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, options);
}

/** Parse one cookie from the raw Cookie header without adding a dependency. */
export function readRefreshCookie(req) {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (name !== REFRESH_COOKIE_NAME) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}
