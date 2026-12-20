import { db, publicUser } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { verifyToken } from '../lib/tokens.js';

/**
 * Require a valid Bearer access token and attach the authenticated user to
 * `req.user`. Identity comes only from the signed token + DB lookup; request
 * bodies, query strings and headers can never choose the user.
 */
export async function requireAuth(req, _res, next) {
  try {
    const header = String(req.headers.authorization ?? '').trim();
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) {
      throw new HttpError(401, 'Authentication required');
    }

    let payload;
    try {
      payload = verifyToken(match[1], 'access');
    } catch {
      throw new HttpError(401, 'Invalid or expired access token');
    }

    const user = await db.findUserById(payload.sub);
    if (!user || (user.tokenVersion ?? 0) !== payload.ver) {
      throw new HttpError(401, 'Session is no longer valid');
    }

    // Expose only safe identity fields; password hashes and token internals
    // must never travel on the request object into controllers or logs.
    req.user = publicUser(user);
    next();
  } catch (error) {
    next(error);
  }
}
