# Media uploads (LM-245)

LM-245 adds validated media uploads with Multer and persistent media rows attached to a memory.
LM-276 (private file access) builds on this lifecycle to serve bytes back through an authenticated
route; until then media files stay on private disk with no read endpoint.

## Endpoints

All routes require `Authorization: Bearer <accessToken>` and live under the owner's memory. Missing
and foreign memories/media both return `404`, so the API never confirms another account's resource.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/memories/:memoryId/media` | List media metadata for the memory |
| POST | `/api/memories/:memoryId/media` | Upload one file in the multipart `file` field |
| DELETE | `/api/memories/:memoryId/media/:mediaId` | Delete the row and its stored file |

### Upload

`POST /api/memories/:memoryId/media` accepts `multipart/form-data` with a single file part named
`file`. The file is parsed into memory with Multer and capped at **50 MiB** (`MAX_MEDIA_BYTES`).

Allowed formats (MIME type, filename extension and magic bytes must all agree — see
`backend/src/lib/file-validation.js`):

- Images: JPEG, PNG, WebP, GIF
- Video: MP4, QuickTime (`.mov`), WebM
- Audio: MP3, WAV, OGG, M4A

`validateMediaUpload()` rejects anything else **before** `writeMediaFile()` runs, so invalid
payloads never touch the filesystem or the store. SVG, PDF, executables and extension-only
spoofing are rejected.

Success: `201 Created`

```json
{
  "media": {
    "id": "…",
    "memoryId": "…",
    "fileName": "holiday.png",
    "mimeType": "image/png",
    "sizeBytes": 123456,
    "createdAt": "2026-12-27T10:00:00.000Z"
  }
}
```

`fileName` is the sanitized original name kept for display only. `storagePath`, `userId` and the
server-side file name are never returned.

### Error contract

Errors keep the API's `{ error, details? }` shape; `details.code` is stable for clients.

| Condition | Status | `details.code` |
| --- | --- | --- |
| Unauthenticated | 401 | — |
| Malformed path ids | 400 | — (`Validation failed`) |
| Memory missing or owned by another account | 404 | — |
| Media missing, foreign or attached to another memory | 404 | — |
| No `file` part (field-only multipart or JSON body) | 400 | `FILE_REQUIRED` |
| File part in a field other than `file` | 400 | `UNEXPECTED_FILE` |
| More than one file part | 400 | `TOO_MANY_FILES` |
| Broken multipart framing / too many fields | 400 | `INVALID_MULTIPART` |
| Empty, traversal-only, control-character or >255-character filename | 400 | `INVALID_FILE_NAME` |
| Missing / non-binary file content | 400 | `INVALID_FILE_CONTENT` |
| Zero-byte file | 400 | `EMPTY_FILE` |
| Declared size does not match the buffer | 400 | `INVALID_FILE_SIZE` |
| Extension does not belong to the declared MIME type | 400 | `EXTENSION_MISMATCH` |
| Leading bytes do not match the declared format | 400 | `SIGNATURE_MISMATCH` |
| File exceeds 50 MiB | 413 | `FILE_TOO_LARGE` (includes `maxBytes`) |
| MIME type not in the allow-list | 415 | `UNSUPPORTED_FILE_TYPE` |

## Private storage

- Files live under `MEDIA_STORAGE_DIR` (defaults to `backend/data/media`, inside the gitignored
  `backend/data/` directory). No Express static or public directory mounts it.
- Stored paths are generated server-side:
  `<userId>/<memoryId>/<uuid><extension>`. The client file name never participates in the path.
- Every lookup requires the authenticated owner's `userId` plus the `memoryId` in the URL, and
  `resolveMediaPath()` refuses any stored path that would escape the media root.
- Files are written with `0o600` permissions and the `wx` flag (no overwrite); created directories use `0o700`.
- Note for the PostgreSQL migration: the Prisma `MediaFile` model currently derives ownership through its `memory` relation (no `userId` column/composite FK), while the JSON-store row carries `userId` for owner-scoped lookups. Keep owner scoping enforced through the memory join or add the matching column/constraint when the Prisma layer becomes live.

## Resource limits

Multer buffers one upload part in memory before validation, so a request can hold up to 50 MiB of
the Node.js heap. Uploads are already covered by the global `/api` per-IP rate limiter
(`middleware/rateLimit.js`, default 300 requests / 15 min), but that still allows memory pressure at
concurrency. A tighter per-route limiter/concurrency cap or a streaming/object-storage upload path
is the planned follow-up.

## Deletion lifecycle

- `DELETE /api/memories/:memoryId/media/:mediaId` deletes the owner-scoped row and removes its
  single stored file. Empty memory directories are left for memory/account deletion rather than
  removed after a per-file delete, so a concurrent upload cannot lose its file to a race.
- `DELETE /api/memories/:id` cascades the memory's media rows and removes its private directory.
- `DELETE /api/auth/me` cascades the account's media rows and removes the account's directory.
- Cleanup failures are logged by error code only; they never leak paths or file names.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `MEDIA_STORAGE_DIR` | `backend/data/media` | Absolute or cwd-relative path. Keep it on private, backed-up storage. |

## Tests

`npm test -w @life-memory/backend` runs:

- `backend/test/file-validation.test.js` — full allow-list/signature/size matrix for the validator.
- `backend/test/media-storage.test.js` — path containment, generated names, write/remove helpers.
- `backend/test/media.http.test.js` — upload/list/delete lifecycle (HTTP), accented UTF-8 filenames,
  allowed kinds, rejection before storage, the 50 MiB cap (`413`), cross-account/cross-memory
  isolation, cascade on memory/account deletion and statistics integration.
- `backend/test/statistics.test.js` — `totalMedia` counts the owner's uploaded rows only.
