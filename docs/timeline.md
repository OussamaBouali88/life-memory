# Timeline (LM-250)

The Timeline screen (`/timeline`) walks through the signed-in user's own memories one UTC
calendar day at a time.

| Ticket | Delivered |
| --- | --- |
| LM-250 | Timeline page listing memories chronologically, anchored on today with previous/next day navigation |

## API contract

`GET /api/timeline` requires `Authorization: Bearer <accessToken>` and is owner-scoped to
`req.user.id`. Missing or foreign rows never appear. Invalid query params return `400` with
`{ error: 'Validation failed', issues }`.

Query params (validated by `timelineQuerySchema` in `shared/src/schemas/timeline.js`):

| Param | Default | Notes |
| --- | --- | --- |
| `date` | today (UTC) | Anchor day in `YYYY-MM-DD`; must be a real calendar date |

Response:

```json
{
  "date": "2025-03-05",
  "period": { "start": "2025-03-05", "end": "2025-03-05" },
  "buckets": [
    {
      "key": "2025-03-05",
      "start": "2025-03-05",
      "end": "2025-03-05",
      "count": 1,
      "memories": [{ "id": "…", "title": "…", "date": "…", "createdAt": "…" }]
    }
  ],
  "total": 1
}
```

- **Day key** — every memory belongs to the UTC calendar day of `memory.date` when present,
  otherwise `memory.createdAt`. This matches `dateFrom`/`dateTo` search filtering and the
  statistics monthly buckets.
- **Memories** — newest first by `date ?? createdAt`, then `createdAt`, then `id` for
  deterministic ties. Each memory carries the same safe fields as `/api/memories` (`id`, `userId`,
  `title`, `description`, `date`, `location`, `categoryId`, `tagIds`, `isFavorite`, `createdAt`,
  `updatedAt`).
- `total` is the number of memories on the day; the response always contains exactly one bucket
  for the requested day, even when it is empty.

## Frontend

`frontend/src/pages/TimelinePage.jsx` replaces the `/timeline` placeholder:

- **Day navigation** — previous/next day buttons step one UTC day at a time; **Today** returns to
  the current UTC day. The heading shows relative labels for today, yesterday and tomorrow.
- **Memories** — the day's memories are listed newest first with title, moment, optional location,
  favorite badge and a clamped description.
- **States** — loading, error with retry, and an empty-day message. Responses are tagged with the
  request they belong to, so a previously selected day's memories never flash while the next day
  loads.

`frontend/src/lib/timeline.js` holds the pure helpers (UTC day arithmetic, day labels, moment
formatting) with unit tests in `frontend/test/timeline.test.js`.

## Security and validation

- `requireAuth` runs at router level for `/api/timeline`; the route is listed in
  `backend/test/security-auth.http.test.js` for the 401 inventory.
- `timelineQuerySchema` validates the real calendar date using the shared `calendarDaySchema`
  (`shared/src/schemas/calendar.js`), so impossible dates such as `2026-02-30` are rejected with
  `400`.
- The service reads only `db.listMemoriesByUser(user.id)`, re-checks `memory.userId === user.id`
  before grouping, and projects memories to an explicit field list.

## Tests

- `backend/test/timeline.test.js` — day selection, newest-first ordering with `createdAt`
  fallback, empty days, injected-clock default date, authentication, calendar-date validation and
  cross-account isolation.
- `frontend/test/timeline.test.js` — UTC day helpers, relative day labels and moment formatting.
