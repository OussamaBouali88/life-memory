# Authorization and request-validation audit (LM-272, LM-273)

Audit of every Express route under `/api`: authentication, owner scoping and input validation.
Every private router is mounted behind `requireAuth` (router-level `router.use`, or inline on
`/api/auth/verify-email/resend`). Identity always comes from the verified access token; request
bodies, query strings and path params never choose the owner.

## Route matrix

| Route | Auth | Ownership / tenant scope | Validation |
| --- | --- | --- | --- |
| `GET /api/health` | public | no private data | none needed |
| `POST /api/auth/register`, `login`, `refresh`, `logout`, `forgot-password`, `reset-password`, `verify-email` | public, rate limited | token/email only | strict body schemas in `shared/src/schemas/auth.js` |
| `POST /api/auth/verify-email/resend` | `requireAuth` | `req.user` | no body |
| `GET /api/auth/me` | `requireAuth` | `req.user` | no input |
| `PATCH /api/auth/me` | `requireAuth` | `req.user.id` | `updateProfileSchema` (strict) |
| `PUT /api/auth/me/password` | `requireAuth` | `req.user.id` | `changePasswordSchema` (strict) |
| `DELETE /api/auth/me` | `requireAuth` | `req.user.id` + password | `deleteAccountSchema` (strict) |
| `GET /api/memories` | `requireAuth` | `listMemoriesByUser` | `paginationSchema` (query) |
| `POST /api/memories` | `requireAuth` | `userId` from token; category/tag ownership checked | `createMemorySchema` (strict) |
| `GET /api/memories/:id` | `requireAuth` | `requireOwnership` (`findMemoryForUser`) | `idParamSchema` |
| `PATCH /api/memories/:id` | `requireAuth` | `updateMemory(id, userId)` inside serialized write | `idParamSchema`, `updateMemorySchema` (strict) |
| `DELETE /api/memories/:id` | `requireAuth` | `deleteMemory(id, userId)` | `idParamSchema` |
| `GET /api/memories/:memoryId/media` | `requireAuth` | `requireOwnedMemory` + `listMediaByMemory(memoryId, userId)` | `memoryIdParamSchema` |
| `POST /api/memories/:memoryId/media` | `requireAuth` | `requireOwnership` **before Multer**; service re-checks inside write | `memoryIdParamSchema`; Multer limits; file validator |
| `GET /api/memories/:memoryId/media/:mediaId/file` | `requireAuth` | `findMediaFileForUser(id, memoryId, userId)` | `mediaIdParamSchema` |
| `DELETE /api/memories/:memoryId/media/:mediaId` | `requireAuth` | `deleteMediaFile(id, memoryId, userId)` | `mediaIdParamSchema` |
| `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id` | `requireAuth` | `...ByUser` / `...ForUser(id, userId)` | `paginationSchema`, `namedResourceSchema`, `updateNamedResourceSchema`, `idParamSchema` |
| `GET/POST /api/tags`, `PATCH/DELETE /api/tags/:id` | `requireAuth` | `...ByUser` / `...ForUser(id, userId)` | `paginationSchema`, `tagSchema`, `updateTagSchema`, `idParamSchema` |
| `GET /api/favorites`; `PUT/DELETE /api/favorites/:memoryId` | `requireAuth` | `setMemoryFavorite(id, userId, ...)` | `paginationSchema`, `memoryIdParamSchema` |
| `GET /api/search` | `requireAuth` | candidates from `listMemoriesByUser`; labels owner-scoped | `searchQuerySchema` (query) |
| `GET /api/timeline` | `requireAuth` | `listMemoriesByUser(user.id)` re-checked per row | `timelineQuerySchema` (query: `view`, calendar `date`) |
| `GET /api/timeline/years` | `requireAuth` | `listMemoriesByUser(user.id)` re-checked per row | no input |
| `GET /api/on-this-day` | `requireAuth` | `listMemoriesByUser(user.id)` re-checked per row | `onThisDayQuerySchema` (query: calendar `date`) |
| `GET /api/statistics` | `requireAuth` | `...ByUser(user.id)` aggregates | no input |
| `GET/PUT /api/privacy/ai` | `requireAuth` | `req.user.id` only | `aiPrivacyUpdateSchema` (strict) |
| `GET/POST /api/conversations`, `GET/POST /api/conversations/:id/messages` | `requireAuth` | `...ForUser` / `...ForConversation(id, userId)` inside serialized writes | `createConversationSchema`, `sendMessageSchema`, `idParamSchema` |

Missing and foreign resources both return `404` (never `403`), so the API never confirms that
another account's row exists.

## Findings fixed in this audit

- **Upload buffering before ownership check (LM-272):** `POST /api/memories/:memoryId/media`
  previously parsed up to 50 MiB with Multer before the service rejected a foreign/missing
  memory. The ownership guard now runs before `uploadSingleFile`, and a malformed multipart
  upload to a foreign memory returns `404` instead of a parser error.
- **Unauthenticated route test inventory (LM-272):** `/api/search` and `/api/statistics` were
  missing from the route-level 401 test; both are now covered.
- **Date coercion (LM-273):** `z.coerce.date()` accepted booleans, numbers and arrays as dates
  (`true` became `1970-01-01`). Memory `date` now accepts only ISO strings, `Date`, `null` or
  omission.
- **Search calendar dates (LM-273):** `dateFrom`/`dateTo` validated only the regex; impossible
  days such as `2026-02-30` are now rejected with `400`.
- **Credential bounds (LM-273):** login, change-password and delete-account passwords are capped
  at 128 characters, and refresh tokens at 512, matching registration.
- **Message length (LM-273):** `sendMessageSchema` accepted 10,000 characters while the retrieval
  boundary rejects questions over 2,000 after the message was already persisted. The route now
  caps content at 2,000, so the request fails validation before anything is stored.

## Tests

- `backend/test/security-auth.http.test.js`: every protected route returns `401` without a token;
  malformed dates, invalid calendar dates and oversized credentials return `400`.
- `backend/test/media.http.test.js`: foreign multipart uploads return `404` before the multipart
  parser runs; owner uploads still get the parser's `400`.
- `backend/test/conversations.test.js`: over-limit messages return `400` and persist nothing.
