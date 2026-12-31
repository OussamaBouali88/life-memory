/**
 * "Explore My Past" rediscovery helpers (LM-254).
 *
 * Pure date/grouping/random-selection helpers keep the page deterministic to
 * test. All comparisons use UTC calendar days because memory dates are stored
 * as UTC ISO strings (a YYYY-MM-DD input becomes midnight UTC).
 */

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Memories whose calendar day matches today's month/day in an earlier year. */
export function onThisDay(memories, now = new Date()) {
  if (!Array.isArray(memories)) return [];
  const today = validDate(now) ?? new Date();
  const currentYear = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const day = today.getUTCDate();

  return memories
    .map((memory) => {
      const date = validDate(memory?.date);
      if (!date) return null;
      if (
        date.getUTCFullYear() >= currentYear ||
        date.getUTCMonth() !== month ||
        date.getUTCDate() !== day
      ) {
        return null;
      }
      return { ...memory, yearsAgo: currentYear - date.getUTCFullYear() };
    })
    .filter(Boolean)
    .sort(
      (a, b) =>
        b.yearsAgo - a.yearsAgo ||
        String(b.date).localeCompare(String(a.date)) ||
        String(a.id).localeCompare(String(b.id)),
    );
}

/** Group dated memories by UTC year, newest year first and newest memory first. */
export function groupMemoriesByYear(memories) {
  if (!Array.isArray(memories)) return [];
  const groups = new Map();

  for (const memory of memories) {
    const date = validDate(memory?.date);
    if (!date) continue;
    const year = date.getUTCFullYear();
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(memory);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, items]) => ({
      year,
      memories: items.sort(
        (a, b) =>
          String(b.date).localeCompare(String(a.date)) ||
          String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
      ),
    }));
}

/** Pick one memory uniformly at random; optional `random` injection aids tests. */
export function pickRandomMemory(memories, random = Math.random) {
  if (!Array.isArray(memories) || memories.length === 0) return null;
  const value = Math.min(0.999999, Math.max(0, Number(random()) || 0));
  return memories[Math.floor(value * memories.length)];
}

/** Pick up to `count` distinct memories in random order. */
export function pickRediscoveries(memories, count = 3, random = Math.random) {
  if (!Array.isArray(memories) || count <= 0) return [];
  const copy = [...memories];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.min(0.999999, Math.max(0, Number(random()) || 0)) * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

/** Query params for reviewing a whole calendar year in Explore. */
export function exploreYearRange(year) {
  const numericYear = Number(year);
  if (!Number.isInteger(numericYear) || numericYear < 1000 || numericYear > 9999) {
    return null;
  }
  return {
    dateFrom: `${numericYear}-01-01`,
    dateTo: `${numericYear}-12-31`,
  };
}

export function formatYearsAgo(years) {
  if (!Number.isFinite(years) || years <= 0) return 'earlier';
  if (years === 1) return '1 year ago';
  return `${years} years ago`;
}
