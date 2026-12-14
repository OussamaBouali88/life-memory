# Account data isolation (LM-232)

LIFE MEMORY stores private data, so one account must never read or mutate another's rows — even
with a valid token and a guessed id. This PR adds an API-layer guard on top of the
user-scoped store methods and the composite foreign keys in the Prisma migration.

## Enforcement layers

1. **Identity comes only from the access token.** `backend/src/middleware/auth.js` verifies the
   Bearer JWT and loads the user; handlers use `req.user.id`. Shared Zod schemas are `.strict()`,
   so a client cannot inject a `userId` through the body.
2. **Scoped reads.** `db.findMemoryForUser(id, userId)` looks up the row and the owner in one
   read. A missing row and a foreign row are indistinguishable (`null`).
3. **Ownership guard at the edge.** `requireOwnership(loadOwned)` runs after `requireAuth`, loads
   the row for `req.user.id` and attaches it as `req.resource`. Missing/foreign rows return
   **404, not 403** — a 403 would confirm that another account's resource exists.

   ```js
   router.get(
     '/:id',
     validate(idParamSchema, 'params'),
     requireOwnership((id, userId) => db.findMemoryForUser(id, userId)),
     getMemory,
   );
   ```

   `GET /api/memories/:id` uses this guard; its controller reads `req.resource` and never
   trusts the raw `:id` for a second lookup.
4. **Service-layer helper.** `assertOwned(resource, userId)` throws `HttpError(404, 'Not found')`
   for an already-loaded row owned by someone else. Use it in services that cannot use the guard.
5. **Database constraints.** `@@unique([id, userId])` on owned models and the composite
   `(memoryId, userId)` / `(tagId, userId)` FKs in `memory_tag` make cross-account links
   impossible even if application code is wrong (see the Prisma migration).

Writes are already serialized inside the store: `updateMemory(id, userId, patch)`,
`deleteMemory(id, userId)` and `setMemoryFavorite(id, userId, ...)` check ownership within the
same write, so a row cannot change owner between the check and the write.

## Checklist for new private endpoints

- [ ] Mounted behind `requireAuth` and, for an id-based row, `requireOwnership`.
- [ ] Uses `req.user.id`; no ownership value accepted from the request.
- [ ] Reads/writes go through user-scoped store methods (`...ForUser(id, userId)`).
- [ ] Missing and foreign resources both return `404`.
- [ ] Counts/lists are filtered by `userId` (`listMemoriesByUser`, `countMemoriesByUser`).
- [ ] Related lookups (categories, tags) are constrained to the same `user_id`.
- [ ] A foreign-account test exists in `backend/test/account-isolation.test.js`.

## Tests

`npm test -w @life-memory/backend` covers: owned row attachment, foreign/missing 404s, the
authentication precondition, `assertOwned`, and the scoped store read against the real store with
a temporary `STORE_FILE`.
