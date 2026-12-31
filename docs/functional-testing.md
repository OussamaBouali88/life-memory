# Functional test suite (LM-281)

`backend/test/functional.test.js` walks complete user journeys against the real
Express app over HTTP. It uses Node's built-in test runner, a temporary JSON
store and a temporary private media directory, so it never touches development
data or external services.

Run it from the repository root:

```bash
npm test -w @life-memory/backend
# or just this suite:
node --test backend/test/functional.test.js
```

## Coverage map

| Journey | What is exercised |
| --- | --- |
| Account | Register, profile read/update, login (including an uppercase email), wrong-password `401`, logout, refresh after logout rejected, protected route without token `401` |
| Memory CRUD | Create with category/tag/date/location, read one, partial update, list, favorite/unfavorite, delete, `404` after delete |
| Uploads | Valid PNG upload, metadata list, authenticated private streaming (headers + exact bytes), invalid/spoofed upload rejected without adding a file, anonymous stream rejected, delete removes the file |
| Search and filtering | Keyword search by title and by description, natural-language query with date intent, category/tag/date-range/media-type filters, oldest/newest ordering, pagination and total, invalid date range `400` |
| Timeline navigation | Chronological ordering of dated memories with undated rows last, year drill-down through inclusive date ranges, and monthly activity buckets returned by statistics (the `/timeline` screen is still a placeholder on `main`, so this is covered at the API level) |
| AI Q&A | Create a conversation, ask a grounded question and receive a matched reply with the correct source title, persisted user/assistant message order, and an explicit no-match reply with no sources |
| Statistics | `totalMemories`, `totalMedia`, `favorites`, `uncategorized`, `topCategories` and `monthlyActivity` all match the records created in the journey |

## Notes

- Each test registers its own account, so tests are independent.
- Rate limits are raised only inside the test process (`RATE_LIMIT_MAX` /
  `AUTH_RATE_LIMIT_MAX`) so the suite never trips the production buckets.
- `DATABASE_URL` is explicitly emptied and `OPENAI_API_KEY` is deleted before
  importing the app, keeping the suite fully offline and deterministic.
- The suite is part of the normal `npm test -w @life-memory/backend` run (185
  tests total at the time of writing, including the 5 functional journeys).
