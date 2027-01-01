# LIFE MEMORY

Personal memory platform. This repository is an npm workspaces monorepo:

```
LM/
├── backend/   Express REST API (routes → controllers → services)
├── frontend/  React + Vite client (Tailwind CSS, React Router, Axios, Lucide React)
└── shared/    Zod validation schemas imported by BOTH sides
```

## Prerequisites

- Node.js >= 20, npm >= 10
- PostgreSQL + pgvector (Epic 02)

## Setup

```bash
npm install                       # installs all workspaces from the root
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# fill in the real values in both .env files — never commit them
```

## Run

```bash
npm run dev        # backend on :4000, frontend on :5173
npm run build      # production frontend bundle
npm run start      # production backend
```

Backend health check: `GET http://localhost:4000/api/health`

Structured JSON logging (`LOG_LEVEL`) and optional 5xx error reporting (`ERROR_REPORTING_WEBHOOK`) are enabled on every response with an `X-Request-Id` header; see [docs/logging.md](./docs/logging.md).

Production deployment (managed PostgreSQL + pgvector, production env templates, frontend build and reverse-proxy requirements) is documented in [docs/deployment.md](./docs/deployment.md), with HTTPS/TLS setup in [docs/https.md](./docs/https.md).

## Environment strategy (LM-214)

- Backend secrets/DB config live in `backend/.env`, loaded and validated by `backend/src/config/env.js` with Zod. The app refuses to start with a malformed environment, and requires `JWT_SECRET` in production.
- Frontend config lives in `frontend/.env`; only variables prefixed with `VITE_` are exposed to the browser. Never put a secret there.
- `.env` files are ignored by Git; only `.env.example` templates are committed.
- Per-environment secret handling, generation and rotation: see [docs/environment-secrets.md](./docs/environment-secrets.md).

## Database schema (LM-219 / LM-220)

The PostgreSQL schema lives in `backend/prisma/schema.prisma` and the initial migration in
`backend/prisma/migrations/20261212213000_init/migration.sql`. Field names stay camelCase in the
client and map to snake_case tables/columns:

| Table | Purpose |
| --- | --- |
| `users` | Account + bcrypt password hash; `email` is `citext` (case-insensitive unique); opt-in AI training consent (`ai_training_consent`, `ai_training_consent_at`, LM-280) |
| `categories` | Per-user, unique name, optional colour, `is_default` for seeded rows (LM-247) |
| `tags` | Per-user, unique name (LM-249) |
| `memories` | Title, description, `memory_date`, location, optional category, `is_favorite` |
| `memory_tag` | Many-to-many memories ↔ tags; carries `user_id` so tags can only link within one account |
| `media_files` | Uploaded files attached to a memory (LM-245), `size_bytes` is `BIGINT` |
| `memory_embeddings` | 1:1 with a memory: `vector(1536)` column + HNSW cosine index |
| `conversations` | AI assistant threads per user (Epic 07) |
| `messages` | `user` / `assistant` / `system` messages inside a conversation |

**Favorites have one source of truth:** `memories.is_favorite` (the `isFavorite` field already
used by the API and JSON store). There is deliberately no `favorites` table; LM-246's endpoints
toggle the boolean on the memory row.

Deleting a user cascades through all of their rows. Deleting a category sets
`memories.category_id` to `NULL`; deleting a memory cascades to its tag links, media and
embedding. Indexes cover the timeline (`user_id`, `memory_date`), favourites and category
filters; redundant single-column `user_id` indexes were dropped because composite indexes already
cover that prefix.

### Tenant isolation (required for LM-221+)

API routes must also enforce ownership at the edge with `requireOwnership` and the user-scoped
store reads; see [docs/account-isolation.md](./docs/account-isolation.md).

The repository layer must scope every query by the authenticated `userId`:
`where: { id, userId }` for `Memory`, `Category`, `Tag` and `Conversation`, and same-owner checks
before attaching a `categoryId` or `tagIds`. Shared Zod schemas validate those ids as UUIDs, and
`@@unique([id, userId])` on owned tables plus the composite `(memoryId, userId)` and
`(tagId, userId)` FKs in `memory_tag` enforce isolation at the database level. `categoryId`
stays a single-column nullable FK so a memory can exist without a category; the repository must
check its owner before writing.

### Apply it

```bash
cd backend
cp .env.example .env      # set DATABASE_URL
npm run db:migrate        # prisma migrate dev — creates the database and applies migrations
npm run db:generate       # regenerate @prisma/client after editing the schema
npm run db:studio         # optional GUI
```

Requirements and operational limits:

- **pgvector >= 0.5.0** is required for the HNSW index. The migration runs
  `CREATE EXTENSION IF NOT EXISTS vector` (and `citext`); your database role must be allowed to
  create extensions. If it is not, install both once as a superuser:
  `psql -d life_memory -c 'CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS citext'`.
- `prisma migrate dev` also creates a **shadow database** and needs extension rights there. On
  managed Postgres where that is impossible, use `npm run db:deploy` (`prisma migrate deploy`) in
  CI/production after installing the extensions yourself.
- The embedding column is `vector(1536)` (OpenAI `text-embedding-3-small`); `Unsupported(...)` is
  not exposed in the generated Prisma client, so similarity queries must use `$queryRaw`. Changing
  the dimension needs a new migration.
- `@default(uuid())` is applied by Prisma, not the database; raw SQL inserts must supply ids.
- Prisma cannot express the HNSW access method: the migration creates it by hand and the schema
  declares it by name to stop `migrate dev` dropping it. **Every future migration must preserve
  `memory_embeddings_embedding_hnsw_idx`.**

The API still runs on the JSON store until the data layer is switched to Prisma in LM-221+.

## Shared validation (LM-215)

Import the same schemas on both sides so client and server agree on the contract:

```js
import { registerSchema, createMemorySchema } from '@life-memory/shared';
```

- Server: `router.post('/path', validate(registerSchema), controller)` (`backend/src/middleware/validate.js`).
- Client: `registerSchema.safeParse(formValues)` before submitting.

## API endpoints

Auth uses short-lived JWT access tokens (15 min) plus **single-use, rotating** refresh tokens
(default 7 days, `JWT_REFRESH_TTL_DAYS`). Send the access token as `Authorization: Bearer <token>`.
The refresh token is stored only as a server-side hash and delivered in an `HttpOnly`,
`SameSite=Lax` cookie (`Secure` in production, path `/api/auth`), so it never appears in a JSON
response body (LM-224).

Refresh tokens rotate on every `/api/auth/refresh`: the presented token is revoked and a
successor is issued in the same login family. Replaying a rotated token revokes the whole family.
See [docs/refresh-token-rotation.md](./docs/refresh-token-rotation.md).

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | — | Create an account (LM-223) |
| POST | `/api/auth/login` | — | Sign in; sets the httpOnly refresh cookie (LM-224) |
| POST | `/api/auth/refresh` | cookie | Rotate the refresh cookie for a new access token (LM-224) |
| POST | `/api/auth/logout` | cookie | Revoke the refresh-token family and clear the cookie (LM-224) |
| POST | `/api/auth/forgot-password` | — | Email a password reset link (LM-227) |
| POST | `/api/auth/reset-password` | — | Set a new password from that link |
| POST | `/api/auth/verify-email` | — | Confirm an email address |
| POST | `/api/auth/verify-email/resend` | ✅ | Resend the confirmation email |
| GET | `/api/auth/me` | ✅ | Read the current profile (LM-228) |
| PATCH | `/api/auth/me` | ✅ | Update name / email (LM-228) |
| PUT | `/api/auth/me/password` | ✅ | Change password, invalidating other sessions |
| DELETE | `/api/auth/me` | ✅ | Delete the account and purge all its data (LM-229, LM-279) — see [docs/full-data-purge.md](./docs/full-data-purge.md) |
| GET | `/api/privacy/ai` | ✅ | Read AI training consent (LM-280) |
| PUT | `/api/privacy/ai` | ✅ | Grant or withdraw explicit AI training consent (LM-280) |
| GET | `/api/privacy/export` | ✅ | Download all account data as JSON (LM-278) — see [docs/account-export.md](./docs/account-export.md) |
| GET | `/api/memories` | ✅ | List the current user's memories |
| POST | `/api/memories` | ✅ | Create a memory (LM-240) |
| GET | `/api/memories/:id` | ✅ | Read one memory (owner only) (LM-241) |
| PATCH | `/api/memories/:id` | ✅ | Partially update a memory (LM-241) |
| DELETE | `/api/memories/:id` | ✅ | Delete a memory (LM-241) |
| GET | `/api/memories/:memoryId/media` | ✅ | List a memory's media (LM-245) |
| POST | `/api/memories/:memoryId/media` | ✅ | Upload one validated media file via Multer (LM-245) |
| GET | `/api/memories/:memoryId/media/:mediaId/file` | ✅ | Stream a private media file (owner only) (LM-276) |
| DELETE | `/api/memories/:memoryId/media/:mediaId` | ✅ | Delete a media file and its stored bytes (LM-245) |
| GET | `/api/search` | ✅ | Search memories with filters, sorting and pagination (LM-258/259) |
| GET | `/api/timeline` | ✅ | Memories grouped by day, week, month or year for the requested anchor day (LM-250/251) |
| GET | `/api/timeline/years` | ✅ | Years with at least one memory, newest first (LM-252) |
| GET | `/api/on-this-day` | ✅ | Same month-day memories from earlier years, grouped by year (LM-253) |
| GET | `/api/statistics` | ✅ | Account-scoped dashboard/statistics aggregates (LM-271) — see [docs/statistics.md](./docs/statistics.md) |

### Scaffolded resources (LM-222)

Route → controller → service modules exist for every remaining resource so feature tickets can
fill in the logic without touching the wiring. Resources that are already backed by the store are
fully working; the rest return `501 Not Implemented` with the ticket that will finish them.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/favorites` | List the user's favorite memories (LM-246) |
| PUT | `/api/favorites/:memoryId` | Mark a memory as favorite (LM-246) |
| DELETE | `/api/favorites/:memoryId` | Remove the favorite mark (LM-246) |
| GET / POST | `/api/categories` | List / create categories (LM-248) |
| PATCH / DELETE | `/api/categories/:id` | Rename/recolor (or clear the color with `color: null`) or delete a category (LM-248) |
| GET / POST | `/api/tags` | List / create tags (LM-249) |
| PATCH / DELETE | `/api/tags/:id` | Rename or delete a tag (LM-249) |
| GET / POST | `/api/conversations` | List / create AI conversations (LM-260) |
| GET / POST | `/api/conversations/:id/messages` | List / send messages in an owned conversation (LM-260) |

Conversation sessions and messages are persisted per user with a composite `(conversation_id,
user_id)` foreign key; see [docs/conversations.md](./docs/conversations.md). Sending a message stores
it and returns a grounded assistant reply from the user's own memories (LM-264/265); see
[docs/ai-rag.md](./docs/ai-rag.md).

New accounts are seeded with nine default categories (`isDefault: true`); see [docs/default-categories.md](./docs/default-categories.md). Existing accounts can be backfilled with `npm run db:seed:categories -w @life-memory/backend`.

Categories and tags are per-user and unique by name (case-insensitive): a duplicate returns `409`.
Deleting a category clears it from the user's memories; deleting a tag strips it from their tag
lists. Both lookups return `404` for another user's resource.

Until Epic 02 adds PostgreSQL + pgvector, data is persisted in `backend/data/db.json`
(gitignored). Point `STORE_FILE` at another path if needed; services already talk to an async
repository so swapping the store does not change the API.

## Media uploads and private access (LM-245 / LM-276)

`POST /api/memories/:memoryId/media` accepts one `multipart/form-data` file part named `file`
(images, video or audio up to 50 MiB). Multer buffers the part in memory with strict limits and
`validateMediaUpload()` checks MIME type, extension and magic bytes **before** the file is stored
under a generated private path; rejected uploads write nothing. `GET /api/memories/:memoryId/media`
lists metadata, `GET /api/memories/:memoryId/media/:mediaId/file` streams the bytes with the verified
`Content-Type`, `Content-Disposition`, `Cache-Control: private, no-store`, `nosniff` and `Range`
support, and `DELETE` removes the row and file. No public static route serves media; every media
route requires the Bearer token and is owner-scoped (`404` for missing or foreign rows). Deleting a
memory or account removes its media rows and private directory. `MEDIA_STORAGE_DIR` overrides the
default `backend/data/media` root. See [docs/media.md](./docs/media.md) for the full contract and
error codes.

## AI privacy (LM-280)

Private memories are never sent to an AI provider without the owner's identity, and are never
used for model training without explicit, recorded consent. AI code must build prompts through
`backend/src/services/ai-privacy.service.js` (`buildAiContext` / `selectMemoriesForAi`) instead
of reading memory rows directly: only the authenticated owner's rows are kept, fields are
minimized, and the training purpose returns `403 AI_TRAINING_CONSENT_REQUIRED` until the owner
opts in via `PUT /api/privacy/ai`. See [docs/ai-privacy.md](./docs/ai-privacy.md).

## AI retrieval and answers (LM-264/265)

Sending a message to a conversation ranks the user's own memories (term overlap by default, pgvector
cosine similarity once LM-262 embeddings exist) and answers strictly from them. No matching memory
means an explicit "could not find" reply with no provider call. The provider is optional: without
`OPENAI_API_KEY` an offline extractive fallback keeps development and tests free. See
[docs/ai-rag.md](./docs/ai-rag.md).

## Memory embeddings (LM-262)

Creating or updating a memory generates a server-side embedding from its title, description, date,
location and owned category/tag names. With both `DATABASE_URL` and an embedding provider
configured, the vector is upserted into `memory_embeddings` through an owner-scoped raw SQL insert
(`WHERE m.user_id = ...`), and deleting a memory removes its embedding first. Sync is best-effort:
memory CRUD still succeeds without a database or API key. Vectors whose size does not match
`AI_EMBEDDING_DIMENSIONS` (default `1536`) are skipped — the offline 64-dimension hash fallback is
never written to a `vector(1536)` column. All provider traffic goes through
`ai-provider.service.js` (LM-269), so API keys and raw provider payloads never reach the HTTP API.

## Question processing (LM-263)

Questions are parsed server-side into owner-scoped date ranges, category/tag references and
keywords (ISO dates, `in July 2024`, `last week`, `last summer`, etc.). Dates boost lexical ranking,
inferred labels never hide memories, and the structured `intent` is returned with the assistant
reply. Parsing is deterministic, offline and matches only the asking user's own categories/tags.

## Search (LM-258/259)

`GET /api/search` searches the signed-in user's own memories and powers the `/explore` screen.
Query params (validated by `searchQuerySchema` in `@life-memory/shared`):

| Param | Default | Notes |
| --- | --- | --- |
| `q` | `''` | Trimmed, max 2000 chars. Empty means browse without ranking. |
| `categoryId` | — | UUID of an owned category; foreign/missing filters return no results |
| `tagIds` | `[]` | Comma-separated UUIDs (max 20); memories must carry all listed tags |
| `dateFrom`, `dateTo` | — | Inclusive `YYYY-MM-DD` on each memory's UTC day; null dates excluded when set |
| `sort` | `relevance` | `relevance` (`newest` when `q` is empty), `newest`, `oldest`, `title` |
| `page`, `limit` | `1`, `10` | `limit` max 50 |
| `mode` | `AI_RETRIEVAL_MODE` | Optional `lexical` or `semantic` |

Response: `{ results, total, page, limit, query, mode, sort }`. Each result keeps the `/api/memories`
fields plus `score` (0..1 rounded to 2 decimals, or `null` on browse) and `source`
(`'lexical'`, `'semantic'` or `null`). Lexical mode reuses `scoreLexical`; semantic mode embeds only
the question text and queries `memory_embeddings` through pgvector scoped by `user_id`, intersecting
candidates with the owner's filtered memories. Semantic search fails closed with
`503 AI_RETRIEVAL_UNAVAILABLE` when no database/retriever is configured or only the offline
`local-extractive` provider is available; no memory rows are sent to the AI provider. See
[docs/search.md](./docs/search.md).

`npm test -w @life-memory/frontend` covers the frontend query-param helper.

## Timeline (LM-250, LM-251, LM-252, LM-253)

`GET /api/timeline?view=day|week|month|year&date=YYYY-MM-DD` returns the signed-in user's own
memories grouped chronologically into buckets for the requested period (UTC calendar days, with
days falling back to `createdAt`, `week` running Monday to Sunday and `year` returning twelve
month buckets). `GET /api/timeline/years` lists the years that contain memories, newest first,
with per-year counts. `GET /api/on-this-day?date=YYYY-MM-DD` returns same month-day memories
from earlier years only, grouped newest year first with `yearsAgo`. All endpoints require the
Bearer token, validate dates with the shared timeline schemas (`400` for invalid views or
impossible dates) and are owner-scoped. The `/timeline` screen offers Day/Week/Month/Year views
with previous/next and Today navigation, jumps to a date or year, years-with-memories chips,
URL-persisted view/date/anchor day, an "On this day" panel, and loading, error/retry and empty
states. See [docs/timeline.md](./docs/timeline.md).

## Security tests (LM-282)

```bash
npm test -w @life-memory/backend
```

The suite uses temporary stores and covers unauthorized access, JWT expiry and refresh rotation,
API authorization, cross-account data isolation, media file validation and AI privacy gates. See
[docs/security-tests.md](./docs/security-tests.md) for the coverage map and test conventions.

## Functional tests (LM-281)

`backend/test/functional.test.js` is part of the backend test run and walks the complete user
journeys over HTTP: account registration/login/logout, memory CRUD, private media uploads,
keyword/natural search and filters, chronological/year navigation, AI Q&A and statistics. See
[docs/functional-testing.md](./docs/functional-testing.md) for the coverage map.

## Cross-browser tests (LM-284)

`npm run test:e2e` runs the Playwright journey on Chrome, Edge and Firefox at desktop (1280×800)
and mobile (390×844) viewports against an isolated backend and Vite dev server. Install the
Playwright browser once with `npx playwright install firefox`; Chrome and Edge use the system
installations. On machines without Chrome or Edge (common on Linux/CI), run a subset such
as `npm run test:e2e -- --project=firefox-desktop --project=firefox-mobile`. See
[docs/cross-browser-testing.md](./docs/cross-browser-testing.md) for the matrix and latest results.

### Transactional email (LM-227)

Password reset and email verification links are generated server-side and stored as SHA-256
hashes with an expiry (1 hour for resets, 24 hours for verification). Tokens are burned
atomically in a single serialized write, so a link can only ever be used once even under
concurrent requests.

No mail provider is configured by default, so `MAIL_TRANSPORT=console` prints each email —
including the link — to the backend log; that is how you test the reset flow locally. The API
also returns a `devUrl`/`verification.devUrl` field only when you explicitly set
`DEV_MAIL_LINKS=true` (never allowed in production). `POST /api/auth/forgot-password` is
unauthenticated and therefore never returns the reset link, whatever the configuration.

To hand emails to a provider, set `MAIL_TRANSPORT=webhook` and `MAIL_WEBHOOK_URL` (both are
required together); the API POSTs `{ from, to, subject, text, html }` as JSON to that URL.

## Frontend routes

| Route | Access | Screen |
| --- | --- | --- |
| `/` | Public | Landing page (LM-233) |
| `/login`, `/register` | Public | Authentication |
| `/forgot-password` | Public | Request a reset link |
| `/reset-password?token=…` | Public | Choose a new password |
| `/verify-email?token=…` | Public | Confirm an email address |
| `/dashboard` | ✅ | Personal activity, real statistics and recent memories (LM-235) |
| `/memories` | ✅ | Browse, search, filter, sort, delete and favorite memories (LM-244, LM-246) |
| `/memories/new` | ✅ | Create a memory with private media uploads (LM-242) |
| `/memories/:id` | ✅ | Memory details, inline edit, media gallery and delete (LM-243, LM-246) |
| `/timeline` | ✅ | Day/week/month/year timeline with period navigation, date/year jumps and On This Day panel (LM-250..LM-253) |
| `/statistics` | ✅ | Account activity, favorites and top categories chart (LM-270) |
| `/explore` | ✅ | Rediscover previous experiences by year/on this day/random, plus search, filter and sort (LM-254, LM-258/259) |
| `/assistant` | ✅ | Chat interface over the LM-260 conversations API, answered from the user's memories (LM-264/265) |
| `/settings` | ✅ | Profile, appearance preferences, password and account deletion |

The app shell (LM-234) uses a persistent sidebar on large screens and an off-canvas drawer on
phones/tablets. Light/dark theming (LM-237) is class-based: `ThemeProvider` stores the choice in
`localStorage` and toggles `.dark` on `<html>`. Layouts are responsive from 360 px up (LM-238).
The settings screen (LM-236) connects profile updates, email verification resend, appearance
preference, password changes and account deletion through the shared API client, validates forms
before submitting, and reports loading/success/error states. `npm test -w @life-memory/frontend`
runs the settings validation and feedback tests.

## Git workflow

See [CONTRIBUTING.md](./CONTRIBUTING.md) for branching conventions and commit rules.
