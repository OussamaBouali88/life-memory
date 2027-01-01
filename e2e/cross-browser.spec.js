import { expect, test } from '@playwright/test';

const API = 'http://localhost:4000/api';

function uniqueEmail(label) {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

async function navigateFromShell(page, label, projectName) {
  if (projectName.includes('mobile')) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const dialog = page.getByRole('dialog', { name: 'Navigation' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('link', { name: label }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await page.getByRole('link', { name: label, exact: true }).first().click();
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page must not scroll horizontally').toBeLessThanOrEqual(1);
}

/**
 * One critical journey per browser/viewport project:
 * register -> dashboard with real data -> Explore rediscovery -> Statistics ->
 * AI assistant Q&A. Runs on Chrome, Edge and Firefox, desktop and mobile.
 */
test('critical memory journeys render and work without console errors', async ({ page }, testInfo) => {
  const pageErrors = [];
  const consoleMessages = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      consoleMessages.push(`${message.type()}: ${message.text()}`);
    }
  });

  const email = uniqueEmail('browser');
  const password = 'StrongPass123';

  // 1. Register through the real form.
  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Name').fill('Browser Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Your memory space' })).toBeVisible();
  await expect(page.getByText('No memories yet')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 2. Seed a real memory through the authenticated API so Dashboard,
  //    Explore, Statistics and the Assistant all have account data to show.
  const token = await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('life-memory.session') ?? 'null');
    return session?.accessToken ?? '';
  });
  expect(token).toBeTruthy();

  const now = new Date();
  const memoryDate = `2024-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(
    now.getUTCDate(),
  ).padStart(2, '0')}`;
  const monthLabel = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(
    new Date(`${memoryDate}T00:00:00.000Z`),
  );
  const yearsAgo = now.getUTCFullYear() - 2024;

  const created = await page.request.post(`${API}/memories`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: {
      title: 'Lisbon sunset',
      description: 'Watched the sunset from the castle and ate pastel de nata.',
      date: memoryDate,
      location: 'Lisbon',
      isFavorite: true,
    },
  });
  expect(created.status()).toBe(201);

  await page.reload();
  await expect(page.getByText('Lisbon sunset')).toBeVisible();
  const statCard = (label) => page.getByText(label, { exact: true }).locator('..');
  await expect(statCard('Memories saved')).toContainText('1');
  await expect(statCard('Favorites')).toContainText('1');
  await expect(statCard('Media files')).toContainText('0');
  await expect(statCard('Active months')).toContainText('1');
  await expect(
    page.getByRole('button', { name: 'Remove “Lisbon sunset” from favorites' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Top categories')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 3. Explore My Past: rediscovery by year plus random memory.
  await navigateFromShell(page, 'Explore My Past', testInfo.project.name);
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole('heading', { name: 'Rediscover your memories' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rediscover your past' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'On this day' })).toBeVisible();
  await expect(page.getByText('1 memory', { exact: true })).toBeVisible();
  await expect(page.getByText(`${yearsAgo} years ago`)).toBeVisible();

  const yearButton = page.getByRole('button', { name: /^2024/ });
  await expect(yearButton).toBeVisible();
  await yearButton.click();
  await expect(yearButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('1 memory found')).toBeVisible();
  await expect(page.getByText('Lisbon sunset').first()).toBeVisible();

  await page.getByRole('button', { name: 'Surprise me' }).click();
  await expect(page.getByText('A random memory')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show another' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 4. Statistics reflect the real aggregate.
  await navigateFromShell(page, 'Statistics', testInfo.project.name);
  await expect(page).toHaveURL(/\/statistics$/);
  await expect(page.getByRole('heading', { name: 'The shape of your story' })).toBeVisible();
  await expect(page.getByRole('img', { name: `${monthLabel} 2024: 1 memory` })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 5. AI assistant answers from the owner's memory and shows its source.
  await navigateFromShell(page, 'AI Assistant', testInfo.project.name);
  await expect(page).toHaveURL(/\/assistant$/);
  await expect(page.getByRole('heading', { name: 'Ask your memories' })).toBeVisible();

  const input = page.locator('#assistant-message');
  await expect(input).toBeEnabled();
  await input.fill('Where did I watch the sunset in Lisbon?');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('log', { name: 'Conversation messages' })).toContainText(
    'Lisbon sunset',
    { timeout: 15_000 },
  );
  await expectNoHorizontalOverflow(page);

  // 6. Back to Dashboard via shell navigation still shows data.
  await navigateFromShell(page, 'Dashboard', testInfo.project.name);
  await expect(page.getByRole('heading', { name: 'Your memory space' })).toBeVisible();
  await expect(page.getByText('Lisbon sunset')).toBeVisible();

  expect(pageErrors, `uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  expect(
    consoleMessages,
    `console errors/warnings: ${consoleMessages.join(' | ')}`,
  ).toEqual([]);
});
