# Timeline (LM-250, LM-251, LM-252, LM-253)

The Timeline screen (`/timeline`) walks through the signed-in user's own memories day by day,
week by week, month by month and year by year, with an "On this day" look-back at earlier years.

| Ticket | Delivered |
| --- | --- |
| LM-250 | Timeline page listing memories chronologically, anchored on today with previous/next day navigation |
| LM-251 | Day, week, month and year views with a view switcher and period-aware navigation |
| LM-252 | Jump to date or year, years-with-memories chips and URL-persisted view/date |
| LM-253 | "On this day" panel and `GET /api/on-this-day` endpoint for same month-day memories from earlier years |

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

### Year index (LM-252)

`GET /api/timeline/years` requires the Bearer token and returns the years in which the signed-in
user has at least one memory, newest first, with the memory count for each year:

```json
{ "years": [{ "year": 2025, "count": 12 }, { "year": 2024, "count": 4 }] }
```

It is owner-scoped like `/api/timeline` and drives the **Years with memories** chips on the page.

### On this day (LM-253)

`GET /api/on-this-day?date=YYYY-MM-DD` returns the signed-in user's memories whose UTC
month-day matches the anchor day (default today) **from earlier years only** — the anchor year
and future years are excluded. It uses the same `date` validation and owner scoping as
`/api/timeline`.

```json
{
  "date": "2026-03-05",
  "groups": [
    {
      "year": 2025,
      "yearsAgo": 1,
      "memories": [{ "id": "…", "title": "…", "date": "…", "createdAt": "…" }]
    }
  ],
  "total": 1
}
```

- **Groups** are ordered newest year first; each carries `year`, `yearsAgo` (`anchorYear - year`)
  and its `memories`, newest first by the same ordering as the timeline.
- Memories without a `date` match on their `createdAt` day, like the timeline day key.
- `total` is the number of memories across all groups. An anchor day with no earlier matches
  returns `{ date, groups: [], total: 0 }`.
- Leap day (`02-29`) only matches earlier leap years because the comparison is on the exact
  `MM-DD` suffix of the UTC calendar day.

## Frontend

`frontend/src/pages/TimelinePage.jsx` replaces the `/timeline` placeholder:

- **View switcher** — Day / Week / Month / Year, driven by `TIMELINE_VIEW_OPTIONS` from
  `@life-memory/shared`.
- **Period navigation** — previous/next buttons step by the active unit; **Today** returns to the
  current UTC day in the active view. The heading shows relative day labels for today, yesterday
  and tomorrow, the ISO week range for weeks, the month and year for months, and the year for
  years.
- **Jump to date or year** — the input accepts a real date (`YYYY-MM-DD`, staying in the current
  view and anchoring on that day) or a four-digit year (`YYYY`, switching to the year view on
  January 1). Invalid input shows an inline error and never calls the API; years outside
  1000–9999 are rejected.
- **Year chips** — one clickable chip per year returned by `GET /api/timeline/years`, switching to
  the year view on that year. The chips are a convenience layer: if the request fails, the input
  still works.
- **URL persistence** — the active `view` and `date` are stored in the query string
  (`/timeline?view=month&date=2025-02-28`), so reloading or sharing the URL restores the same
  period. When a month/year step clamped to a shorter month, `anchorDay` stores the preferred
  day-of-month (`/timeline?view=month&date=2025-02-28&anchorDay=31`) so the next step still lands
  on March 31. Invalid or unknown params fall back to the day view anchored on today.
- **Memories** — the day view lists that day's memories; week, month and year views render
  non-empty day/month sections in chronological order. Every item shows title, moment, optional
  location, favorite badge and a clamped description.
- **On this day** — a panel below the timeline follows the selected date's month-day, groups
  earlier years, labels how many years ago each group is, and has its own loading, error/retry
  and empty states. It requests `/api/on-this-day` independently of `/api/timeline`.
- **States** — loading, error with retry, and empty-period messages never present stale data
  from a previously selected period (responses are tagged with the request they belong to).

`frontend/src/lib/timeline.js` holds the pure helpers (UTC day arithmetic, anchor-preserving
period stepping, URL state resolution, jump parsing, period/bucket/On-This-Day labels and moment
formatting) with unit tests in `frontend/test/timeline.test.js`.

## Security and validation

- `requireAuth` runs at router level for `/api/timeline`, `/api/timeline/years` and
  `/api/on-this-day`; all three routes are listed in `backend/test/security-auth.http.test.js`
  for the 401 inventory.
- `timelineQuerySchema` and `onThisDayQuerySchema` validate `view` and real calendar dates using
  the shared `calendarDaySchema` (`shared/src/schemas/calendar.js`), so impossible dates such as
  `2026-02-30` are rejected with `400`.
- The service reads only `db.listMemoriesByUser(user.id)`, re-checks `memory.userId === user.id`
  before grouping, and projects memories to an explicit field list.

## Tests

- `backend/test/timeline.test.js` — day/week/month/year bucketing, ISO week boundaries crossing
  month and year, leap-day February, year-view months, years index counts and ordering,
  newest-first ordering with `createdAt` fallback, injected-clock default view/date,
  authentication, view/date validation and cross-account isolation.
- `backend/test/on-this-day.test.js` — earlier-years-only matching, grouping/ordering and
  `yearsAgo`, `createdAt` fallback, leap-day handling, field projection, injected-clock default
  date, authentication/validation and cross-account isolation.
- `frontend/test/timeline.test.js` — UTC helpers, period shifting, the two-step anchor test
  (Jan 31 → Feb 28 → Mar 31), URL state resolution including `anchorDay`, jump parsing, period,
  bucket and On-This-Day labels, and moment formatting.
