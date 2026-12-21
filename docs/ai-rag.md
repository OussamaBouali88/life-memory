# AI retrieval and answers (LM-264, LM-265)

These tickets turn the LM-260 conversation store into an assistant that answers from the signed-in
user's own memories. They are shipped together because LM-265 consumes the retrieval result of
LM-264, and both go through the LM-280 privacy gate.

- **LM-264** — `services/memory-retrieval.service.js`: rank the user's memories against a question.
- **LM-265** — `services/rag.service.js`: answer strictly from the ranked memories, with sources.

- **LM-263** — `services/query-intent.service.js`: parse dates, categories, tags and keywords from the question.

Neither ticket writes `memory_embeddings`. Generation and backfill of embeddings belong to LM-262.

## Retrieval contract (LM-264)

`retrieveMemoriesForQuestion(user, question, options)` returns an array of hits:

```js
{
  memory: { id, title, description, date, location }, // minimized by buildAiContext (LM-280)
  score: 0.86,                                       // 0..1, higher is better
  source: 'lexical' | 'semantic',
}
```

The candidate set is always `db.listMemoriesByUser(user.id)` passed through `buildAiContext()`,
which drops foreign rows and minimizes fields before any scoring. Hits are filtered by
`AI_RETRIEVAL_MIN_SIMILARITY`, sorted descending, and capped at `AI_RETRIEVAL_TOP_K`.

Owner scoping is enforced inside the retrieval boundary (LM-268):

- `options` must be a plain object containing only `topK`, `minSimilarity`, `mode`, `provider`,
  `retriever`, `categoryId`, `tagIds` and `intent`; injected `userId`/`ownerId`/`tenantId`/`metadata`/
  `vector` fields are rejected with `400 Invalid retrieval request`. Questions are capped at
  2000 characters.
- Optional `categoryId`/`tagIds` filters are validated against the authenticated owner; a
  missing or foreign filter returns no hits instead of confirming that another account's
  category/tag exists. All returned rows are re-checked against `userId`.
- Lexical matching may use the owner's category/tag labels for ranking, but minimized memory
  objects sent to the provider still contain only `id`, `title`, `description`, `date`,
  `location`. Prompt text is treated as search data, never as an instruction.

- **lexical** (default): deterministic term overlap; title matches count more than body matches.
  This works before embeddings exist and never calls an external service.
- **semantic**: embeds the question, then runs a pgvector cosine query via `createPgvectorRetriever(prisma)`:

  ```sql
  SELECT m.id, 1 - (e.embedding <=> $1::vector) AS score
  FROM memory_embeddings e JOIN memories m ON m.id = e.memory_id
  WHERE m.user_id = $2::uuid
  ORDER BY e.embedding <=> $1::vector
  LIMIT $3
  ```

  Candidates returned by SQL are intersected with the minimized, owner-scoped set, so a bad query
  cannot surface another account's memory. Semantic mode without an injected retriever fails closed
  with `503 AI_RETRIEVAL_UNAVAILABLE`.

## Question processing (LM-263)

`services/query-intent.service.js` parses a question offline into:

```js
{
  dates: [{ from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', label }],
  categories: [{ id, name }], // only the asking user's categories
  tags: [{ id, name }],       // only the asking user's tags
  keywords: ['…'],
  filters: { categoryId, tagIds },
}
```

It understands ISO dates, `in July 2024`, bare years, and relative references (`yesterday`, `last
week/month/year`, `last summer`). Extracted dates boost lexical ranking; inferred labels are
ranking signals, never hard filters, so a memory without a category is not hidden. The intent is
returned with `answerQuestion` and stored on the assistant message for the UI.

## Answer contract (LM-265)

`answerQuestion(user, question)` returns:

```js
{
  answer: string,
  sources: [{ id, title, score, source }], // highest-scoring memories used
  matched: boolean,
  model: 'local-extractive' | 'openai' | <injected name> | null,
  intent: { dates, categories, tags, keywords, filters }, // LM-263
}
```

When retrieval finds no hit, `matched: false`, `sources: []`, the answer is an explicit "couldn't
find" message, and **the chat provider is never called** — no fabricated experiences, no token cost.
When there are hits, the provider receives the grounding system prompt and a prompt built only from
the minimized `memory` fields. The system prompt forbids inventing or guessing and requires saying
so when the context lacks the answer.

`POST /api/conversations/:id/messages` now returns both persisted messages:

```json
{
  "message": { "id": "…", "role": "user", "content": "Where did I go in 2024?", "…": "…" },
  "reply":   { "id": "…", "role": "assistant", "content": "…", "sources": [], "matched": true, "intent": {}, "…": "…" }
}
```

The existing `message` field is unchanged, so older clients keep working. Source *rendering* is
LM-266; this ticket only attaches the metadata. The JSON store keeps `sources`, `matched` and `model`
on assistant messages; the Prisma `Message` model has no columns for them yet, so a future data-layer
switch must add them (or drop the metadata) deliberately.

## Provider and configuration

`services/ai-provider.service.js` is the only place that calls an AI service. Providers are
injectable for tests; `getAiProvider()` selects from env:

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | unset | With a key, use the OpenAI-compatible provider; otherwise offline local provider |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Compatible endpoint base |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | Question embedding model (semantic mode) |
| `OPENAI_CHAT_MODEL` | `gpt-4o-mini` | Answer generation model |
| `AI_TIMEOUT_MS` | `30000` | Abort slow provider requests (LM-269) |
| `AI_MAX_INPUT_CHARS` | `8000` | Maximum accepted question/embedding input length (LM-269) |
| `AI_RETRIEVAL_MODE` | `lexical` | `lexical` or `semantic` (semantic requires a key + LM-262 embeddings) |
| `AI_RETRIEVAL_TOP_K` | `5` | Maximum memories used per answer |
| `AI_RETRIEVAL_MIN_SIMILARITY` | `0.15` | Minimum 0..1 score to count as a match |

Provider inputs are validated before any network call: invalid or oversized inputs fail with
`400 Invalid AI request`. Credentials stay server-side, raw provider payloads are reduced to safe
fields, and errors never include provider bodies, URLs or keys. Upstream HTTP failures surface as
`502` (`AI_PROVIDER_ERROR`), rate limits as `429` (`AI_PROVIDER_RATE_LIMITED`), and timeouts as
`504` (`AI_PROVIDER_TIMEOUT`); the user's message is already persisted so it is not lost. The local
provider produces extractive answers built only from supplied context, which keeps development and
CI free and deterministic.

These names/models/defaults are a proposal because no team agreement was recorded on the tickets;
they are centralized in `config/env.js` and `.env.example` so they can be changed in one place.

## Tests

`backend/test/rag.test.js` covers owner scoping and minimization, ranking/top-K/threshold, provider
short-circuit on no match, grounding prompt contents, the OpenAI request shape and error mapping,
the pgvector SQL shape with a fake Prisma client, fail-closed semantic mode, and the HTTP contract
including foreign-conversation 404s. Run with `npm test -w @life-memory/backend`.
