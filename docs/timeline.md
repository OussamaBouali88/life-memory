# Timeline (LM-250, LM-251)

The Timeline screen (`/timeline`) walks through the signed-in user's own memories day by day,
week by week, month by month and year by year.

| Ticket | Delivered |
| --- | --- |
| LM-250 | Timeline page listing memories chronologically, anchored on today with previous/next day navigation |
| LM-251 | Day, week, month and year views with a view switcher and period-aware navigation |

## API contract

`GET /api/timeline` requires `Authorization: Bearer <accessToken>` and is owner-scoped to
`req.user.id`. Missing or foreign rows never appear. Invalid query params return `400` with
`{ error: 'Validation failed', issues }`.

Query params (validated by `timelineQuerySchema` in `shared/src/schemas/timeline.js`):

| Param | Default | Notes |
| --- | --- | --- |
| `view` | `day` | `day`, `week`, `month` or `year` |
| `date` | today (UTC) | Anchor day in `YYYY-MM-DD`; must be a real calendar date |

Response:

```json
{
  "view": "week",
  "date": "2025-03-05",
  "period": { "start": "2025-03-03", "end": "2025-03-09" },
  "buckets": [
    {
      "key": "2025-03-03",
      "start": "2025-03-03",
      "end": "2025-03-03",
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
- **Periods** — day: the anchor day; week: Monday to Sunday (ISO week) containing the anchor;
  month: the full calendar month; year: January 1 to December 31.
- **Buckets** — day: one day; week and month: one bucket per day in the period; year: one bucket
  per month (`key: "YYYY-MM"`). Empty buckets are included with `count: 0` and `memories: []`.
  Buckets are in chronological order.
- **Memories inside a bucket** — newest first by `date ?? createdAt`, then `createdAt`, then `id`
  for deterministic ties. Each memory carries the same safe fields as `/api/memories` (`id`,
  `userId`, `title`, `description`, `date`, `location`, `categoryId`, `tagIds`, `isFavorite`,
  `createdAt`, `updatedAt`).
- `total` is the number of memories in the period.

Period navigation changes the anchor by one unit of the active view. The frontend preserves the
original day-of-month across month and year steps, so clamping in a shorter month does not drift
(Jan 31 → Feb 28 → Mar 31; Feb 29 → Feb 28 → … → Feb 29 in the next leap year).

## Frontend

`frontend/src/pages/TimelinePage.jsx` replaces the `/timeline` placeholder:

- **View switcher** — Day / Week / Month / Year, driven by `TIMELINE_VIEW_OPTIONS` from
  `@life-memory/shared`.
- **Period navigation** — previous/next buttons step by the active unit; **Today** returns to the
  current UTC day in the active view. The heading shows relative day labels for today, yesterday
  and tomorrow, the ISO week range for weeks, the month and year for months, and the year for
  years.
- **Memories** — the day view lists that day's memories; week, month and year views render
  non-empty day/month sections in chronological order. Every item shows title, moment, optional
  location, favorite badge and a clamped description.
- **States** — loading, error with retry, and empty-period messages never present stale data
  from a previously selected period (responses are tagged with the request they belong to).

`frontend/src/lib/timeline.js` holds the pure helpers (UTC day arithmetic, anchor-preserving
period stepping, period/bucket labels and moment formatting) with unit tests in
`frontend/test/timeline.test.js`.

## Security and validation

- `requireAuth` runs at router level for `/api/timeline`; the route is listed in
  `backend/test/security-auth.http.test.js` for the 401 inventory.
- `timelineQuerySchema` validates `view` and real calendar dates using the shared
  `calendarDaySchema` (`shared/src/schemas/calendar.js`), so impossible dates such as
  `2026-02-30` are rejected with `400`.
- The service reads only `db.listMemoriesByUser(user.id)`, re-checks `memory.userId === user.id`
  before grouping, and projects memories to an explicit field list.

## Tests

- `backend/test/timeline.test.js` — day/week/month/year bucketing, ISO week boundaries crossing
  month and year, leap-day February, year-view months, newest-first ordering with `createdAt`
  fallback, injected-clock default view/date, authentication, view/date validation and
  cross-account isolation.
- `frontend/test/timeline.test.js` — UTC helpers, period shifting, the two-step anchor test
  (Jan 31 → Feb 28 → Mar 31), period and bucket labels, and moment formatting.
