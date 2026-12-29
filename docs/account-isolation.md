# Account data isolation (LM-232)

LIFE MEMORY stores private data, so one account must never read or mutate another's rows — even
with a valid token and a guessed id. The existing code already prevented IDOR against the JSON
store; this PR adds defense-in-depth and a reusable API-layer guard on top of the user-scoped
store methods and the composite foreign keys in the Prisma migration.

## Enforcement layers

1. **Identity comes only from the access token.** `backend/src/middleware/auth.js` verifies the
   Bearer JWT and loads the user; handlers use `req.user.id`. Request-body schemas such as
   `createMemorySchema` and `updateProfileSchema` are `.strict()`, so a client cannot inject a
   `userId` through the body. Path/query schemas (`idParamSchema`, `paginationSchema`) validate
   their own fields but are never used to decide ownership.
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
4. **Owner assertion helper.** `assertOwned(resource, userId)` throws `HttpError(404, 'Not found')`
   for an already-loaded row owned by someone else. `requireOwnership` calls it on every row it
   loads, so a future loader that forgets to scope its query still cannot expose another account's
   data. Services can reuse it when they cannot use the guard.
5. **Database constraints.** `@@unique([id, userId])` on `Memory`, `Category` and `Tag` (the
   models with data behind them today) and the composite `(memoryId, userId)` / `(tagId, userId)`
   FKs in `memory_tag` make cross-account links impossible even if application code is wrong
   (see the Prisma migration). `Conversation` is implemented with the same pattern; its
   `(id, user_id)` composite unique and owner-safe message FK are documented in
   [conversations.md](./conversations.md).

6. **Data-layer ownership enforcement (LM-221).** The store itself requires every owned row to
   reference an existing account and rejects any update that tries to change `userId`.
   `createMemory` / `updateMemory` also validate that a memory's `categoryId` and every `tagIds`
   entry belong to the same owner inside the serialized write, so a caller that bypasses the
   service cannot attach another account's category or tag. This applies to `createMemory`,
   `updateMemory`, `createCategory`, `createTag`, `updateCategoryForUser` and `updateTagForUser`;
   violations throw `HttpError(400)`. The service checks remain for friendlier validation order.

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
- [ ] A foreign-account test exists in `backend/test/account-isolation.test.js`, and an HTTP-level
      test in `backend/test/account-isolation.http.test.js` locks in the route wiring.

## Tests

`npm test -w @life-memory/backend` covers: owned row attachment, foreign/missing 404s, rejection
of a foreign row returned by an unscoped loader, the authentication precondition, `assertOwned`,
and the scoped store read against the real store with a temporary `STORE_FILE`. The HTTP test
starts the Express app and asserts that Alice can read her memory (200) while Bob gets 404 for the
same id — so removing the guard from the route fails CI. It also checks that PATCH/DELETE memory
and favorite mutations by another account return 404 without changing Alice's row, and that
memories cannot be created or updated with another account's category/tag ids.

`backend/test/ownership-data-layer.test.js` covers LM-221 directly: missing/unknown owners on
create, foreign category/tag links on create and update, ownership reassignment on memory,
category and tag updates, scoped memory/category/tag reads and mutations, list/count scoping, and
per-account data purge on user deletion.
