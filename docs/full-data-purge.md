# Permanent account deletion and full data purge (LM-279)

`DELETE /api/auth/me` (password-confirmed) permanently removes an account and everything tied to
it, in dependency order:

1. **pgvector embeddings** — `deleteAllUserEmbeddings(userId)` deletes rows from
   `memory_embeddings` belonging to the account's memories while those memory rows still exist to
   identify them. No-op when `DATABASE_URL` is not configured; errors are logged by code only.
2. **Owned store rows** — `db.deleteUser(userId)` removes the user, `memories`, `categories`,
   `tags`, `mediaFiles`, `conversations`, `messages`, `authTokens` and `refreshTokens`. Old access
   JWTs are rejected because `requireAuth` can no longer load the user.
3. **Private media files on disk** — `discardUserMedia(userId)` removes the user's directory under
   `MEDIA_STORAGE_DIR`, so uploaded bytes do not outlive the account.

Other accounts are never touched: every step is keyed by the caller's `userId`.

## Tests

`backend/test/full-data-purge.test.js` checks the real HTTP endpoint with two accounts and a file
on disk: after deleting Alice, all of her rows and her private media directory are gone, her old
JWT is rejected, and Bob's data remains. A unit test checks that the embedding purge SQL is scoped
to the owner's id.
