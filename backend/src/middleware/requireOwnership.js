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
export function requireOwnership(
  loadOwned,
  { param = 'id', attachAs = 'resource', message = 'Not found' } = {},
) {
  return async function ownershipGuard(req, res, next) {
    try {
      if (!req.user?.id) {
        throw new HttpError(401, 'Authentication is required before ownership is checked');
      }

      const resource = await loadOwned(req.params[param], req.user.id);
      if (!resource) {
        return res.status(404).json({ error: message });
      }

      // Even if a future loader forgets to scope its query, the row must still
      // belong to the caller. assertOwned throws the same 404, so the response
      // is identical for a missing and a foreign id.
      assertOwned(resource, req.user.id);

      req[attachAs] = resource;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Assert an already-loaded row belongs to the caller (service-layer guard). */
export function assertOwned(resource, userId) {
  // Keep the body identical to the guard's missing-row response: no code or
  // details that could distinguish a foreign row from a missing one.
  if (!resource || resource.userId !== userId) {
    throw new HttpError(404, 'Not found');
  }
  return resource;
}
