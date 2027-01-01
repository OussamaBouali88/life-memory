# Cross-browser compatibility testing (LM-284)

The Playwright suite in `e2e/cross-browser.spec.js` runs the same critical user
journey on **Chrome**, **Microsoft Edge** and **Firefox**, at both a desktop and
a mobile viewport.

## Test matrix

| Project | Browser | Viewport | Notes |
| --- | --- | --- | --- |
| `chrome-desktop` | Google Chrome (`channel: 'chrome'`) | 1280 × 800 | Desktop sidebar navigation; requires system-installed Chrome |
| `edge-desktop` | Microsoft Edge (`channel: 'msedge'`) | 1280 × 800 | Desktop sidebar navigation; requires system-installed Edge |
| `firefox-desktop` | Playwright Firefox | 1280 × 800 | Desktop sidebar navigation |
| `chrome-mobile` | Google Chrome | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer; requires system-installed Chrome |
| `edge-mobile` | Microsoft Edge | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer; requires system-installed Edge |
| `firefox-mobile` | Playwright Firefox | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer; narrow touch viewport, not full mobile emulation (Playwright does not support `isMobile` on Firefox) |

## Journey covered on every project

1. Register through the real `/register` form and land on `/dashboard`.
2. Seed a dated, favorited memory through the authenticated API.
3. Reload the Dashboard and verify the real statistics values, recent memory
   link and favorite state render (LM-235).
4. Navigate to **Explore My Past** using the shell navigation (sidebar on
   desktop, drawer on mobile), verify the shared On This Day panel, drill into
   the 2024 year chip, verify the search result, and open a random memory via
   **Surprise me** (LM-254).
5. Navigate to **Statistics** and verify the real monthly-activity chart.
6. Navigate to **AI Assistant**, ask a question about the saved memory, and
   verify the grounded reply with its source.
7. Return to the Dashboard, check there are no uncaught page errors or
   console warnings/errors, and assert there is no horizontal overflow at any
   of the main screens.

## Setup and run

```bash
npm install
# Playwright Firefox comes from Playwright; Chrome and Edge use system installs.
npx playwright install firefox
npm run test:e2e
```

Chrome (`channel: 'chrome'`) and Edge (`channel: 'msedge'`) use the browsers
installed on the machine. Edge is typically absent on Linux and CI images, so
run the relevant projects explicitly there:

```bash
# Linux/CI without Chrome or Edge:
npm run test:e2e -- --project=firefox-desktop --project=firefox-mobile
# One project at a time:
npx playwright test --project=firefox-desktop
# Projects whose system browsers are available:
npx playwright test --project=chrome-desktop --project=firefox-desktop
```

The Playwright config starts an isolated backend (`NODE_ENV=test`, temporary
`.e2e/db.json` and `.e2e/media`) and the Vite dev server on port 5173, waits for
both, and deletes `.e2e/` at the start of every run. Projects run sequentially
because the JSON store writes atomically by renaming a temp file; concurrent
writers can collide on Windows. HTML report output goes to `playwright-report/`
(both `.e2e/` and the report folders are gitignored).

## Latest runs

### Review follow-up (2027-01-01, Linux)

`npx playwright test --project=firefox-desktop --project=firefox-mobile`
passed both projects on Playwright Firefox 146.0.1 (Playwright 1.58.0),
including the stricter real-statistic, favorite-state, console error/warning
and shared On This Day assertions. Chrome and Edge are not installed on this
Linux machine, so those projects were not run here.

### Full matrix run (2026-12-31, Windows)

Environment: Chrome 159.0.8154.113, Edge 159.0.4402.78, Playwright Firefox
146.0.1 (Playwright 1.58.0).

| Project | Result |
| --- | --- |
| `chrome-desktop` | ✅ Passed |
| `edge-desktop` | ✅ Passed |
| `firefox-desktop` | ✅ Passed |
| `chrome-mobile` | ✅ Passed |
| `edge-mobile` | ✅ Passed |
| `firefox-mobile` | ✅ Passed |

`6 passed (2.0m)` — no retries, no uncaught page errors, no horizontal overflow.
This run predates the review follow-up assertions above.

## Known limitation

An initial parallel run failed once with `EPERM` while renaming the JSON store
file during concurrent project writes on Windows. Running the projects with
`workers: 1` resolved it; if the app moves to PostgreSQL in a later sprint the
constraint can be relaxed.
