import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Natural-language question processing (LM-263).
 *
 * Turns a question into owner-scoped dates, category/tag references and
 * keywords. All labels come from the signed-in user's own category/tag rows,
 * so the extraction never reveals or matches another account's vocabulary.
 * Parsing is deterministic and fully offline; no provider call is needed.
 */

const STOPWORDS = new Set([
  'a', 'an', 'and', 'at', 'about', 'did', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'into', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'that',
  'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'which', 'who',
  'with', 'you', 'your', 'find', 'show', 'remember', 'tell', 'please', 'give',
]);

const MONTHS = {
  january: 1, janvier: 1, february: 2, fevrier: 2, march: 3, mars: 3,
  april: 4, avril: 4, may: 5, mai: 5, june: 6, juin: 6, july: 7, juillet: 7,
  august: 8, aout: 8, september: 9, septembre: 9, october: 10, octobre: 10,
  november: 11, novembre: 11, december: 12, decembre: 12,
};
const MONTH_PATTERN = Object.keys(MONTHS).join('|');
const SEASONS = { spring: [3, 5], summer: [6, 8], autumn: [9, 11], fall: [9, 11], winter: [12, 2] };

function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function iso(year, month = 1, day = 1) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function lastDay(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function yearRange(year) {
  return { from: iso(year), to: iso(year, 12, 31), label: String(year) };
}

function monthRange(year, month) {
  return {
    from: iso(year, month),
    to: iso(year, month, lastDay(year, month)),
    label: `${pad(month)}/${year}`,
  };
}

function weekRange(now, offsetWeeks) {
  const day = now.getUTCDay() || 7; // Monday = 1
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() - day + 1 + offsetWeeks * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10), label: offsetWeeks ? 'last week' : 'this week' };
}

function monthOffsetRange(now, offsetMonths) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
  return {
    from: iso(start.getUTCFullYear(), start.getUTCMonth() + 1),
    to: iso(start.getUTCFullYear(), start.getUTCMonth() + 1, lastDay(start.getUTCFullYear(), start.getUTCMonth() + 1)),
    label: offsetMonths ? 'last month' : 'this month',
  };
}

function dayOffset(now, days) {
  const date = new Date(now);
  date.setUTCDate(now.getUTCDate() + days);
  return iso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Extract explicit and relative date references as inclusive UTC ranges. */
export function parseDates(question, now = new Date()) {
  const text = normalize(question);
  const dates = [];
  const add = (range) => {
    if (range && !dates.some((item) => item.from === range.from && item.to === range.to)) {
      dates.push(range);
    }
  };

  for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const [, year, month, day] = match;
    const date = iso(Number(year), Number(month), Number(day));
    add({ from: date, to: date, label: date });
  }

  for (const match of text.matchAll(new RegExp(`\\b(${MONTH_PATTERN})\\s+((?:19|20)\\d{2})\\b`, 'g'))) {
    add(monthRange(Number(match[2]), MONTHS[match[1]]));
  }

  for (const match of text.matchAll(/\b(?:in|during|from)\s+((?:19|20)\d{2})\b/g)) {
    add(yearRange(Number(match[1])));
  }
  for (const match of text.matchAll(/\b((?:19|20)\d{2})\b/g)) {
    add(yearRange(Number(match[1])));
  }

  if (text.includes('yesterday')) {
    const day = dayOffset(now, -1);
    add({ from: day, to: day, label: 'yesterday' });
  }
  if (text.includes('today')) {
    const day = dayOffset(now, 0);
    add({ from: day, to: day, label: 'today' });
  }
  if (text.includes('last week')) add(weekRange(now, -1));
  if (text.includes('this week')) add(weekRange(now, 0));
  if (text.includes('last month')) add(monthOffsetRange(now, -1));
  if (text.includes('this month')) add(monthOffsetRange(now, 0));
  if (text.includes('last year')) add(yearRange(now.getUTCFullYear() - 1));
  if (text.includes('this year')) add(yearRange(now.getUTCFullYear()));

  for (const [name, [fromMonth, toMonth]] of Object.entries(SEASONS)) {
    if (!text.includes(`last ${name}`)) continue;
    const year = fromMonth > toMonth ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
    add({
      from: iso(year, fromMonth),
      to: iso(year, toMonth, lastDay(year, toMonth)),
      label: `last ${name}`,
    });
  }

  return dates;
}

function tokens(text) {
  return normalize(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token) && !/^\d+$/.test(token));
}

function labelTokens(text) {
  return new Set(tokens(text));
}

/** 1 when a memory's date falls inside any extracted date range, else 0. */
export function scoreDateMatch(memory, dates = []) {
  if (!Array.isArray(dates) || dates.length === 0 || !memory?.date) return 0;
  const value = new Date(memory.date);
  if (Number.isNaN(value.getTime())) return 0;
  const day = value.toISOString().slice(0, 10);
  return dates.some((range) => range.from <= day && day <= range.to) ? 1 : 0;
}

/** Owner-scoped label matching plus date/keyword extraction. */
export async function parseQuestionIntent(user, question, options = {}) {
  if (!user?.id || typeof user.id !== 'string') {
    throw new HttpError(401, 'Authentication required');
  }
  if (typeof question !== 'string' || !question.trim()) {
    throw new HttpError(400, 'A question is required');
  }

  const normalized = normalize(question);
  const matches = async (list) =>
    list.filter((item) => item?.userId === user.id && typeof item.name === 'string' && item.name.trim().length >= 3)
      .filter((item) => normalized.includes(normalize(item.name)))
      .map(({ id, name }) => ({ id, name }));

  const categories = await matches(await db.listCategoriesByUser(user.id));
  const tags = await matches(await db.listTagsByUser(user.id));
  const dates = parseDates(question, options.now ?? new Date());

  const consumed = new Set([
    ...Object.keys(MONTHS),
    ...Object.keys(SEASONS).flatMap((season) => [season, `last ${season}`]),
    'yesterday', 'today', 'week', 'month', 'year', 'last', 'this',
  ]);
  for (const label of [...categories, ...tags]) {
    for (const token of labelTokens(label.name)) consumed.add(token);
  }

  const keywords = [...new Set(tokens(question).filter((token) => !consumed.has(token)))].slice(0, 20);

  return {
    question,
    dates,
    categories,
    tags,
    keywords,
    filters: {
      categoryId: categories[0]?.id ?? null,
      tagIds: tags.map((tag) => tag.id),
    },
  };
}
