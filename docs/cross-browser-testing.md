# Cross-browser compatibility testing (LM-284)

The Playwright suite in `e2e/cross-browser.spec.js` runs the same critical user
journey on **Chrome**, **Microsoft Edge** and **Firefox**, at both a desktop and
a mobile viewport.

## Test matrix

| Project | Browser | Viewport | Notes |
| --- | --- | --- | --- |
| `chrome-desktop` | Google Chrome (`channel: 'chrome'`) | 1280 × 800 | Desktop sidebar navigation |
| `edge-desktop` | Microsoft Edge (`channel: 'msedge'`) | 1280 × 800 | Desktop sidebar navigation |
| `firefox-desktop` | Playwright Firefox | 1280 × 800 | Desktop sidebar navigation |
| `chrome-mobile` | Google Chrome | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer |
| `edge-mobile` | Microsoft Edge | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer |
| `firefox-mobile` | Playwright Firefox | 390 × 844, touch, 2× DPR | Off-canvas navigation drawer |

## Journey covered on every project

1. Register through the real `/register` form and land on `/dashboard`.
2. Seed a dated, favorited memory through the authenticated API.
3. Reload the Dashboard and verify real statistics and recent memories render
   (LM-235).
4. Navigate to **Explore My Past** using the shell navigation (sidebar on
   desktop, drawer on mobile), drill into the 2024 year chip, verify the search
   result, and open a random memory via **Surprise me** (LM-254).
5. Navigate to **Statistics** and verify the real monthly-activity chart.
6. Navigate to **AI Assistant**, ask a question about the saved memory, and
   verify the grounded reply with its source.
7. Return to the Dashboard, check there are no uncaught page errors, and assert
   there is no horizontal overflow at any of the main screens.

## Setup and run

```bash
npm install
# Chromium and Firefox come from Playwright; Chrome and Edge use the system installs.
npx playwright install chromium firefox
npm run test:e2e
```

The Playwright config starts an isolated backend (`NODE_ENV=test`, temporary
`.e2e/db.json` and `.e2e/media`) and the Vite dev server on port 5173, waits for
both, and deletes `.e2e/` at the start of every run. Projects run sequentially
because the JSON store writes atomically by renaming a temp file; concurrent
writers can collide on Windows. HTML report output goes to `playwright-report/`
(both `.e2e/` and the report folders are gitignored).

## Latest run (2026-12-31, Windows)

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

## Known limitation

An initial parallel run failed once with `EPERM` while renaming the JSON store
file during concurrent project writes on Windows. Running the projects with
`workers: 1` resolved it; if the app moves to PostgreSQL in a later sprint the
constraint can be relaxed.
