# Refresh-token rotation (LM-225)

Access tokens stay short-lived HS256 JWTs (15 minutes). Refresh tokens are now **opaque,
single-use values** stored in the JSON store as SHA-256 hashes — not long-lived JWTs.

## Session shape

`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/reset-password` and
`PUT /api/auth/me/password` all return:

```json
{
  "user": { "id": "...", "email": "..." },
  "tokens": {
    "accessToken": "<JWT, 15m>",
    "refreshToken": "<opaque, 7d by default>",
    "tokenType": "Bearer",
    "expiresIn": 900
  }
}
```

`POST /api/auth/refresh` returns the same shape plus `tokens.refreshTokenExpiresAt`, and
**revokes the token that was presented**. The frontend's existing interceptor (`lib/api.js`)
already refreshes on 401, so a silent refresh transparently replaces both values.

## Rotation and theft response

Each login creates a `familyId`. Rotation happens inside one serialized store write:

1. Look up the hash. Unknown → `401 INVALID_REFRESH_TOKEN`.
2. Already revoked or expired → see below.
3. Insert a successor in the **same family**, revoke the presented token and link them with
   `replacedById`.

If a revoked token is ever presented again, it is treated as theft: **every active token in
that family is revoked** and the API returns `401 TOKEN_REUSE_DETECTED`. A stolen token can no
longer silently extend a session alongside the legitimate one. The successor is also revoked,
so the victim must sign in again — that is intentional: it makes the compromise visible.

| Situation | HTTP | `details.code` |
| --- | --- | --- |
| Missing/unknown token | 401 | `INVALID_REFRESH_TOKEN` (400 when the field is absent) |
| Expired token | 401 | `REFRESH_TOKEN_EXPIRED` |
| Replayed / revoked token | 401 | `TOKEN_REUSE_DETECTED` |

## Logout and session invalidation

`POST /api/auth/logout` with `{ "refreshToken": "..." }` revokes the whole family and returns
`204`. A missing token is a no-op. It is safe to call even if the token was already revoked or
the account was deleted.

Password change and password reset revoke **all** refresh families of the user, in addition to
bumping `tokenVersion` (which invalidates old access JWTs). Deleting an account removes its
refresh rows with the other user data.

`JWT_REFRESH_TTL_DAYS` (default `7`, max `365`) controls the lifetime. Expired rows can be
cleaned up with `db.deleteExpiredRefreshTokens(now)`.

## Storage and isolation

Stored record (never the raw token):

```js
{ id, userId, familyId, tokenHash, createdAt, expiresAt, revokedAt, replacedById }
```

`userId` is part of every record, and `revokeAllRefreshTokensForUser(userId)` is the only bulk
operation. Refresh rows are removed on account deletion, so they cannot outlive their owner.

## Tests

`npm test -w @life-memory/backend` covers hash-only storage, successor linking, replay →
family revocation, concurrent double-rotation (exactly one winner), expiry, logout, password
change and cross-user isolation. Tests run against the real store with a temporary `STORE_FILE`.
