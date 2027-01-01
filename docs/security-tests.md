# Security test suite (LM-282)

Run the backend suite from the repository root:

```bash
npm test -w @life-memory/backend
```

Tests use Node's built-in test runner (`node:test` and `node:assert/strict`).
HTTP tests set a temporary `STORE_FILE`, a deterministic test `JWT_SECRET` and
start the Express app on an ephemeral port, so they never touch local
development data, external services or the network.

## Coverage map

| Requirement | Tests |
| --- | --- |
| Unauthorized access prevention | `security-auth.http.test.js` calls every protected route without credentials and expects `401` before validation or handlers run. It also covers malformed authorization headers, tampered signatures, expired and wrong-type JWTs, tokens for missing/deleted users and tokens invalidated by `tokenVersion`. |
| JWT expiry / refresh handling | Access tokens carry a 900-second lifetime and expired tokens are rejected with `401`. `security-auth.http.test.js` exercises login, refresh rotation, single-use replay inside the grace window (`REFRESH_ALREADY_ROTATED`), replay after the grace window (`TOKEN_REUSE_DETECTED`, whole family revoked), expired refresh rows, unknown tokens, logout and password-change invalidation. `refresh-tokens.test.js` covers the lower-level rotation/reuse cases, including concurrent rotation. |
| API authorization | `security-auth.http.test.js` verifies strict schemas reject injected authorization fields (`tokenVersion`, `emailVerified`, `userId`, `createdAt`), malformed UUID path parameters return `400`, login failures do not reveal whether an email exists, and owner-only routes reject foreign resources. |
| User data isolation | `security-isolation.http.test.js` verifies memories, favorites, categories and tags are listed, read, updated and deleted only by their owner; cross-account category/tag ids cannot be attached to a memory; duplicate names are scoped per user; account deletion requires the password, purges only that account's rows and revokes its access/refresh tokens. Existing `account-isolation.test.js` and `account-isolation.http.test.js` cover the ownership guard and scoped store read. `timeline.test.js` and `on-this-day.test.js` verify timeline results, the years index and On This Day include only the caller's own memories and reject invalid views or calendar dates with `400`. |
| File validation | `file-validation.test.js` covers the media upload validator (allow-list, filename, extension, MIME type, magic bytes, size cap, empty/malformed payloads and error codes). `security-auth.http.test.js` verifies media endpoints require authentication and validate ids before Multer or handlers run. |
| Media uploads | `media.http.test.js` and `media-storage.test.js` cover LM-245: validated Multer uploads, the 50 MiB cap (`413`), rejection before anything is written, authenticated and owner-scoped list/upload/delete, cross-account and cross-memory isolation, generated private storage paths that cannot escape the media root, cascade cleanup on memory/account deletion and `totalMedia` statistics. No media route is publicly reachable. |
| Private media access | `media.http.test.js` and `media-storage.test.js` cover LM-276: authenticated owner-scoped streaming through `/api/memories/:memoryId/media/:mediaId/file`, verified `Content-Type`, `Content-Disposition`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Range` (`206`), cross-account/cross-memory `404`s, missing-file handling and read-path containment in `locateMediaFile`/`resolveMediaPath`. |
| AI privacy safeguards | `ai-privacy.http.test.js` covers opt-in consent, ownership-scoped/minimized AI context, fail-closed helpers and the training consent gate (see [ai-privacy.md](./ai-privacy.md)). `ai-retrieval-security.test.js` covers LM-268 owner scoping, cross-account category/tag filters, prompt-injection queries, strict option validation and unauthenticated/invalid input rejection. `ai-integration.test.js` covers LM-269 provider input validation, timeout/rate-limit/upstream error mapping, safe payloads and credential isolation. |

## Media file validation contract

`backend/src/lib/file-validation.js` exports `validateMediaUpload(file, { maxBytes })`.
`backend/src/middleware/upload-media.js` configures Multer to parse a single `file` part into
memory with a matching 50 MiB size limit, and `media.service.js` calls the validator **before**
writing bytes to storage or the database (LM-245). The validator
checks that the sanitized filename extension belongs to the declared MIME type
and that the leading bytes match the format's magic signature.

| Condition | HTTP status | `details.code` |
| --- | --- | --- |
| Missing file or non-object input | 400 | `FILE_REQUIRED` |
| Empty, traversal-only or control-character filename | 400 | `INVALID_FILE_NAME` |
| Buffer missing / not binary | 400 | `INVALID_FILE_CONTENT` |
| Zero-byte file | 400 | `EMPTY_FILE` |
| Declared size does not match buffer length | 400 | `INVALID_FILE_SIZE` |
| File exceeds `maxBytes` (default 50 MiB) | 413 | `FILE_TOO_LARGE` |
| MIME type not in `ALLOWED_MEDIA_TYPES` | 415 | `UNSUPPORTED_FILE_TYPE` |
| Extension does not belong to the MIME type | 400 | `EXTENSION_MISMATCH` |
| Leading bytes do not match the declared format | 400 | `SIGNATURE_MISMATCH` |

Allowed formats: JPEG and PNG/WebP/GIF images; MP4, QuickTime and WebM video;
MP3, WAV, OGG and M4A audio. SVG, PDF, executables and extension-only spoofing
are rejected. The returned `fileName` is a display name only; storage must use a
generated path and never interpolate the client name into a filesystem path.

## Conventions for new tests

- Reserve a temp directory with `mkdtemp` and set `process.env.STORE_FILE`
  before dynamically importing `db/store.js`, `app.js` or env-dependent modules.
- Set `process.env.JWT_SECRET` and mail settings before those imports as well;
  keep the test secret long enough for the env schema.
- Start the app with `app.listen(0, '127.0.0.1')`, close it in `test.after`, and
  remove the temp directory.
- Avoid sleeps: manipulate timestamps on store records or use the injected
  clock in `refresh-tokens.js` where a test needs expiry/grace-window behavior.
