/**
 * Dashboard view helpers (LM-235).
 *
 * The dashboard reads real account-scoped data from GET /api/statistics and
 * GET /api/memories. Keeping the shaping logic pure makes the loading, empty
 * and populated states easy to test without a browser.
 */

/** Which stats panel the Dashboard should render for the current request state. */
export function dashboardPanel({ loading, error, stats }) {
  if (loading) return 'loading';
  if (error) return 'error';
  if (!stats) return 'empty';
  return 'ready';
}

/** Summary cards shared by the Dashboard. Never invents values for missing data. */
export function buildDashboardStats(stats) {
  const source = stats ?? {};
  const activity = Array.isArray(source.monthlyActivity) ? source.monthlyActivity : [];

  return [
    { key: 'memories', label: 'Memories saved', value: source.totalMemories ?? 0 },
    { key: 'favorites', label: 'Favorites', value: source.favorites ?? 0 },
    { key: 'media', label: 'Media files', value: source.totalMedia ?? 0 },
    { key: 'activeMonths', label: 'Active months', value: activity.length },
  ];
}

function timestamp(memory) {
  const value = Date.parse(memory?.createdAt ?? '');
  return Number.isNaN(value) ? 0 : value;
}

/** Most recently created memories first, capped to `limit`. */
export function recentMemories(memories, limit = 5) {
  if (!Array.isArray(memories)) return [];
  return [...memories]
    .sort((a, b) => timestamp(b) - timestamp(a) || String(b?.id).localeCompare(String(a?.id)))
    .slice(0, Math.max(0, limit));
}

/** Last `maxMonths` activity buckets, still in chronological order. */
export function activityWindow(monthlyActivity, maxMonths = 6) {
  if (!Array.isArray(monthlyActivity)) return [];
  return monthlyActivity.slice(-Math.max(0, maxMonths));
}

/** Top categories list, tolerating a missing/stale payload. */
export function topCategories(stats, limit = 4) {
  const list = Array.isArray(stats?.topCategories) ? stats.topCategories : [];
  return list.slice(0, Math.max(0, limit));
}
