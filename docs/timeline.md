# Timeline and On This Day (LM-250, LM-251, LM-252, LM-253)

The Timeline screen (`/timeline`) walks through the signed-in user's own memories day by day,
week by week, month by month and year by year. It supports direct jumps to a date or year and
surfaces earlier-year memories from the same month-day under **On this day**.

| Ticket | Delivered |
| --- | --- |
| LM-250 | Timeline page listing memories chronologically, anchored on today with previous/next day navigation |
| LM-251 | Day, week, month and year views with a view switcher and period-aware navigation |
| LM-252 | Date/year jump form, clickable years-with-memories chips, and view/date kept in the URL |
| LM-253 | "On this day" panel grouping same month-day memories from earlier years |

## API contract

All three endpoints require `Authorization: Bearer <accessToken>` and are owner-scoped to
`req.user.id`. Missing or foreign rows never appear. Invalid query params return `400` with
`{ error: 'Validation failed', issues }`.

### `GET /api/timeline`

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
  statistics monthly buckets. `date` is date-only for the requested anchor; the response echoes
  the resolved anchor and inclusive `period`.
- **Periods** — day: the anchor day; week: Monday to Sunday (ISO week) containing the anchor;
  month: the full calendar month; year: January 1 to December 31.
- **Buckets** — day: one day; week and month: one bucket per day in the period; year: one bucket
  per month (`key: "YYYY-MM"`). Empty buckets are included with `count: 0` and `memories: []`.
  Buckets are in chronological order.
- **Memories inside a bucket** — newest first by `date ?? createdAt`, then `createdAt`, then `id`
  for deterministic ties. Each memory carries the same safe fields as `/api/memories`
  (`id`, `userId`, `title`, `description`, `date`, `location`, `categoryId`, `tagIds`,
  `isFavorite`, `createdAt`, `updatedAt`).
- `total` is the number of memories in the period.

Period navigation changes the anchor by one unit of the active view. The frontend keeps the
anchor inside the target period by clamping (Jan 31 + 1 month → Feb 28/29, Feb 29 + 1 year →
Feb 28).

### `GET /api/timeline/years`

No query params. Returns the years that contain at least one of the user's memories, newest
first:

```json
{ "years": [{ "year": 2024, "count": 2 }, { "year": 2023, "count": 1 }] }
```

The Timeline page uses this list for one-click year jumps.

### `GET /api/on-this-day`

| Param | Default | Notes |
| --- | --- | --- |
| `date` | today (UTC) | Anchor day in `YYYY-MM-DD` |

Returns memories whose UTC month-day matches `date` in an **earlier** year (current and future
years are excluded). A February 29 anchor only matches earlier leap years. Groups are ordered
newest year first; memories within each group follow the timeline order.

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

## Frontend

`frontend/src/pages/TimelinePage.jsx` replaces the `/timeline` placeholder:

- **View switcher** — Day / Week / Month / Year, driven by `TIMELINE_VIEW_OPTIONS` from
  `@life-memory/shared`.
- **Period navigation** — previous/next buttons step by the active unit; **Today** returns to the
  current UTC day in the active view. The heading shows relative day labels for today, yesterday
  and tomorrow.
- **Jump controls** — the jump form accepts a real `YYYY-MM-DD` date (keeps the current view) or
  a bare four-digit year (switches to the year view). Invalid input shows an inline error and no
  request is sent. Years-with-memories chips jump straight to that year. Keyboard submission
  works through the form.
- **URL state** — `view` and `date` live in the query string (`?view=month&date=2025-03-05`), so
  reloading or sharing the URL restores the period. Invalid URL values fall back to today's day
  view in the client before any request is made (and the API still validates them).
- **Memories** — the day view lists that day's memories; week, month and year views render
  non-empty day/month sections in chronological order. Every item shows title, moment, optional
  location, favorite badge and a clamped description.
- **On this day** — a panel below the timeline follows the selected date's month-day, groups
  earlier years, labels how many years ago each group is, and has its own loading, error/retry
  and empty states. It requests `/api/on-this-day` independently of `/api/timeline`.
- **States** — loading, error with retry, and empty-period messages never present stale data
  from a previously selected period (responses are tagged with the request they belong to).

`frontend/src/lib/timeline.js` holds the pure helpers (UTC day arithmetic, period labels,
`resolveTimelineParams`, `parseTimelineJump`, moment formatting) with unit tests in
`frontend/test/timeline.test.js`.

## Security and validation

- `requireAuth` runs at router level for `/api/timeline` and `/api/on-this-day`; every route is
  listed in `backend/test/security-auth.http.test.js` for the 401 inventory.
- `timelineQuerySchema` and `onThisDayQuerySchema` validate `view` and real calendar dates using
  the shared `calendarDaySchema` (`shared/src/schemas/calendar.js`, also reused by search date
  filters), so impossible dates such as `2026-02-30` are rejected with `400`.
- Services read only `db.listMemoriesByUser(user.id)` and re-check `memory.userId === user.id`
  before grouping, and project memories to an explicit field list.

## Tests

- `backend/test/timeline.test.js` — day/week/month/year bucketing, ISO week boundaries crossing
  month and year, leap-day February, year view months, newest-first ordering with `createdAt`
  fallback, year index, On This Day earlier-year matching and leap-day handling, injected-clock
  default date, authentication and validation errors, and cross-account isolation.
- `frontend/test/timeline.test.js` — UTC helpers, period shifting/clamping, period and bucket
  labels, moment formatting, URL param resolution, and jump parsing.
