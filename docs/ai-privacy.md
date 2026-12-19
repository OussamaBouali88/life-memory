# AI data privacy safeguards (LM-280)

Personal memories are private by default. Any AI feature (RAG, semantic search,
embeddings or future model training) must obey two rules:

1. **Answering a request** may use only memories owned by the authenticated user
   making that request, and only the fields needed to answer it.
2. **Model training** may never use private memories without explicit, recorded
   consent from the owner of those memories.

## Enforcement module

`backend/src/services/ai-privacy.service.js` is the single gate between stored
memories and any AI provider. AI code must not read memory rows and send them
upstream directly.

| Purpose | Entry point | Ownership | Fields sent | Consent |
| --- | --- | --- | --- | --- |
| Answer a user request | `buildAiContext(user, memories, { limit })` or `selectMemoriesForAi(user, memories)` | Only rows where `memory.userId === user.id` | `id`, `title`, `description`, `date`, `location` | Not required |
| Build a training dataset | `selectMemoriesForAi(user, memories, { purpose: AI_PURPOSES.TRAINING })` | Only rows where `memory.userId === user.id` | Same minimized fields | Required |

Behavior on edge cases:

- Missing or unauthenticated `user` → `401`. Identity always comes from
  `req.user`, never from a request body or query parameter.
- Foreign rows in the supplied array are discarded for context building, so an
  unscoped loader cannot leak another account's memory. Use
  `assertMemoriesOwned(user, memories)` when the caller needs a hard `404` for
  any foreign row instead.
- Training without consent throws `403` with
  `details.code = "AI_TRAINING_CONSENT_REQUIRED"`.
- Unsupported purpose, non-array memories or an out-of-range `limit`
  (`1..50`) → `400`.
- Context rows are minimized to the five fields above; `userId`, `categoryId`,
  `tagIds`, `isFavorite` and timestamps are never included. The context is capped
  at 50 memories (`limit` defaults to 20).

Consent requires **both** `aiTrainingConsent === true` and a recorded
`aiTrainingConsentAt` timestamp. A lone truthy flag or a timestamp without the
explicit boolean is not consent.

## Consent API

Consent is per account, starts disabled, and can be changed only by the account
owner through an authenticated request.

```http
GET /api/privacy/ai
Authorization: Bearer <access token>
```

```json
{
  "aiPrivacy": {
    "aiTrainingConsent": false,
    "aiTrainingConsentAt": null
  }
}
```

```http
PUT /api/privacy/ai
Authorization: Bearer <access token>
Content-Type: application/json

{ "aiTrainingConsent": true }
```

The request schema (`aiPrivacyUpdateSchema` in `@life-memory/shared`) is strict
and accepts only a boolean `aiTrainingConsent`.

- `true` records an ISO-8601 timestamp once. Sending `true` again is idempotent
  and keeps the original timestamp.
- `false` withdraws consent and clears the timestamp. A later opt-in records a
  new timestamp.
- There is no way to set another user's consent; the account is taken from the
  verified access token.

The JSON store keeps these fields on the user record. PostgreSQL stores them as
`users.ai_training_consent` (default `false`) and
`users.ai_training_consent_at` (nullable), added by migration
`20261219000000_ai_privacy_consent`.

## Wiring future AI features

`backend/src/services/conversations.service.js` is still a `501` stub. When
LM-260+ adds retrieval:

```js
import { db } from '../db/store.js';
import { buildAiContext } from './ai-privacy.service.js';

const memories = await db.listMemoriesByUser(user.id);
const context = buildAiContext(user, memories, { limit: 20 });
// Send only `context` to the server-side AI provider.
```

A training pipeline must call `selectMemoriesForAi` with
`{ purpose: AI_PURPOSES.TRAINING }` at dataset-build time, so withdrawal blocks
the next run. Embedding and similarity queries must be scoped to `user.id`
first; `buildAiContext` is the final defense-in-depth filter.

## Tests

`backend/test/ai-privacy.http.test.js` uses the real Express app and a temporary
`STORE_FILE` to cover:

- default-off settings and `401` without a token;
- explicit opt-in, idempotency, withdrawal and a fresh timestamp on re-opt-in;
- strict request validation and per-account consent isolation;
- answering context that drops foreign rows and minimizes fields;
- training rejected with `AI_TRAINING_CONSENT_REQUIRED` until consent is recorded;
- fail-closed handling of missing identity, malformed users and invalid limits.
