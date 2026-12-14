import { HttpError } from '../lib/http-error.js';

/**
 * Resource-level ownership guard (LM-232).
 *
 * `loadOwned(id, userId)` must return the row only when it belongs to the
 * caller. Missing and foreign rows are both reported as 404, so the API never
 * confirms that another account's resource exists.
 *
 * Usage:
 *   router.get('/memories/:id', requireAuth,
 *     requireOwnership((id, userId) => db.findMemoryForUser(id, userId)),
 *     controller);
 *   // controller reads req.resource
 */
export function requireOwnership(loadOwned, { param = 'id', attachAs = 'resource' } = {}) {
  return async function ownershipGuard(req, res, next) {
    try {
      if (!req.user?.id) {
        throw new HttpError(401, 'Authentication is required before ownership is checked');
      }

      const resource = await loadOwned(req.params[param], req.user.id);
      if (!resource) {
        return res.status(404).json({ error: 'Not found' });
      }

      req[attachAs] = resource;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Assert an already-loaded row belongs to the caller (service-layer guard). */
export function assertOwned(resource, userId) {
  if (!resource || resource.userId !== userId) {
    throw new HttpError(404, 'Not found', { code: 'NOT_FOUND' });
  }
  return resource;
}
