# Statistics calculations (LM-271)

`GET /api/statistics` returns dashboard/statistics aggregates computed from the signed-in user's
real records — no placeholder values. Requires `Authorization: Bearer <accessToken>`.

## Response

```json
{
  "totalMemories": 4,
  "totalMedia": 1,
  "favorites": 2,
  "uncategorized": 1,
  "topCategories": [
    { "id": "...", "name": "Travel", "color": "#3b82f6", "count": 2 }
  ],
  "monthlyActivity": [
    { "month": "2024-05", "count": 1 },
    { "month": "2024-06", "count": 1 }
  ]
}
```

| Field | Calculation |
| --- | --- |
| `totalMemories` | Number of memories owned by `req.user.id` |
| `totalMedia` | Number of media files owned by `req.user.id` (`db.countMediaByUser`), including files uploaded via LM-245 |
| `favorites` | Owned memories with `isFavorite === true` |
| `uncategorized` | Owned memories with no category or a stale category id |
| `topCategories` | Owned categories with at least one memory, sorted by count descending then name, limited to 8 |
| `monthlyActivity` | `YYYY-MM` buckets from `memory.date` (when the moment happened) falling back to `memory.createdAt`, in chronological order |

## Isolation

All source collections are read through `db.listMemoriesByUser(user.id)`,
`db.listCategoriesByUser(user.id)` and `db.countMediaByUser(user.id)`. Categories are matched by id against the caller's own
categories, so a stale or foreign category id cannot leak into `topCategories` or inflate counts.
Unauthenticated requests get `401`.

## Tests

`npm test -w @life-memory/backend` includes `backend/test/statistics.test.js`, which exercises the
real Express app with a temporary store: empty account, multiple categories/favorites/months, and
a second account whose records never appear in the first account's aggregates.
