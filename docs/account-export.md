# Account data export (LM-278)

`GET /api/privacy/export` downloads everything the signed-in account owns as a portable JSON file.
Requires `Authorization: Bearer <accessToken>`; unauthenticated requests get `401`.

Headers:
- `Content-Type: application/json; charset=utf-8`
- `Content-Disposition: attachment; filename="life-memory-export-YYYY-MM-DD.json"`
- `Cache-Control: no-store`

## Document shape

```json
{
  "formatVersion": 1,
  "exportedAt": "2026-12-31T...",
  "user": { "id": "...", "email": "...", "displayName": "...", "emailVerified": true, "aiTrainingConsent": false, ... },
  "memories": [ ... ],
  "categories": [ ... ],
  "tags": [ ... ],
  "mediaFiles": [ { "id", "memoryId", "fileName", "mimeType", "sizeBytes", "createdAt" } ],
  "conversations": [ { "...conversation", "messages": [ ... ] } ]
}
```

Every collection comes from a user-scoped store method (`listMemoriesByUser`, `listConversationsByUser`,
etc.), so no other account's rows can appear. Messages are loaded with
`listMessagesForConversation(conversation.id, user.id)`.

## Excluded data

- `passwordHash`, access/refresh tokens and one-time verification/reset tokens.
- `storagePath` on media rows (internal server filesystem path). The exported `mediaFiles` entries
  keep only the user-visible metadata; LM-279 removes the underlying private files on deletion.

## Tests

`backend/test/account-export.test.js` (real Express app, temporary store) checks headers, all
collections, isolation from a second account, empty accounts, and that hashes, tokens, storage
paths and foreign data never appear in the response.
