import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

/**
 * Cross-browser functional suite (LM-284).
 *
 * Starts an isolated backend (temporary JSON store and media directory) and the
 * Vite dev server, then runs the same critical journeys on Chrome, Edge and
 * Firefox at both desktop and mobile viewports. No development data is touched.
 */
const here = dirname(fileURLToPath(import.meta.url));
const runtimeDir = join(here, '.e2e');

// Fresh store on every run so repeated executions stay independent.
rmSync(runtimeDir, { recursive: true, force: true });

const backendEnv = {
  ...process.env,
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: '4000',
  STORE_FILE: join(runtimeDir, 'db.json'),
  MEDIA_STORAGE_DIR: join(runtimeDir, 'media'),
  JWT_SECRET: 'life-memory-e2e-cross-browser-secret-2026',
  CORS_ORIGIN: 'http://localhost:5173',
  MAIL_TRANSPORT: 'console',
  DEV_MAIL_LINKS: 'false',
  AI_RETRIEVAL_MODE: 'lexical',
  AI_RETRIEVAL_MIN_SIMILARITY: '0.15',
  RATE_LIMIT_MAX: '5000',
  AUTH_RATE_LIMIT_MAX: '5000',
  DATABASE_URL: '',
  OPENAI_API_KEY: '',
};

const desktopViewport = { width: 1280, height: 800 };
const mobileViewport = { width: 390, height: 844 };

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // The shared JSON store writes atomically by renaming a temp file; on Windows
  // concurrent writers can collide, so run the six projects sequentially.
  fullyParallel: false,
  workers: 1,
  forbidOnly: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node backend/src/server.js',
      url: 'http://127.0.0.1:4000/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
      env: backendEnv,
    },
    {
      command: 'npm run dev -w @life-memory/frontend -- --host localhost --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
  // Chrome and Edge use system installations (channel), not Playwright's
  // bundled browsers. Select a subset with `--project=firefox-desktop` where
  // they are not installed.
  projects: [
    {
      name: 'chrome-desktop',
      use: { browserName: 'chromium', channel: 'chrome', viewport: desktopViewport },
    },
    {
      name: 'edge-desktop',
      use: { browserName: 'chromium', channel: 'msedge', viewport: desktopViewport },
    },
    {
      name: 'firefox-desktop',
      use: { browserName: 'firefox', viewport: desktopViewport },
    },
    {
      name: 'chrome-mobile',
      use: {
        browserName: 'chromium',
        channel: 'chrome',
        viewport: mobileViewport,
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'edge-mobile',
      use: {
        browserName: 'chromium',
        channel: 'msedge',
        viewport: mobileViewport,
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'firefox-mobile',
      use: {
        browserName: 'firefox',
        viewport: mobileViewport,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
  ],
});
