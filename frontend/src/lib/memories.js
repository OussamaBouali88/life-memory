import { createMemorySchema } from '@life-memory/shared';

/** Backend paginationSchema caps limit at 100. */
export const PAGE_LIMIT = 100;
/** Shared createMemorySchema limits tagIds to max(20). */
export const MAX_TAGS_PER_MEMORY = 20;

/** Number of pages needed to read a list of `total` items at PAGE_LIMIT. */
export function pageCount(total, limit = PAGE_LIMIT) {
  return Math.max(1, Math.ceil((Number(total) || 0) / limit));
}

/** Walk every page of a list endpoint so large accounts are never truncated. */
export async function fetchAllPages(get, path, key) {
  const first = await get(path, { params: { page: 1, limit: PAGE_LIMIT } });
  const items = Array.isArray(first.data?.[key]) ? [...first.data[key]] : [];
  const total = Number(first.data?.total ?? items.length);

  for (let page = 2; page <= pageCount(total); page += 1) {
    const response = await get(path, { params: { page, limit: PAGE_LIMIT } });
    const batch = response.data?.[key];
    if (Array.isArray(batch)) items.push(...batch);
  }

  return items;
}

/**
 * `z.coerce.date()` would turn '' into 1970-01-01; normalize empty inputs to
 * null before validating so clearing or omitting a date stays a null date.
 */
export function normalizeDateInput(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
}

function mapIssues(issues) {
  const errors = {};
  for (const issue of issues ?? []) {
    const field = issue.path?.length ? issue.path.join('.') : 'form';
    if (!errors[field]) errors[field] = issue.message;
  }
  return errors;
}

/**
 * Validate a create/edit memory form with the exact shared schema used by the
 * API, so client-side errors match server-side validation (title, length,
 * UUIDs, date, 20-tag cap).
 */
export function validateMemoryForm(input = {}) {
  const candidate = {
    title: input.title ?? '',
    description: input.description ?? '',
    date: normalizeDateInput(input.date),
    location: input.location ?? '',
    categoryId: input.categoryId || null,
    tagIds: Array.isArray(input.tagIds) ? input.tagIds : [],
    isFavorite: Boolean(input.isFavorite),
  };

  const parsed = createMemorySchema.safeParse(candidate);
  if (!parsed.success) {
    return { status: 'invalid', errors: mapIssues(parsed.error.issues) };
  }
  return { status: 'valid', value: parsed.data };
}

/** Convert a validated payload into the PATCH body for an existing memory. */
export function toMemoryPatch(value) {
  const patch = { ...value };
  if (!patch.categoryId) patch.categoryId = null;
  if (!patch.date) patch.date = null;
  return patch;
}

/** YYYY-MM-DD key for date comparisons, or '' when the memory has no date. */
export function memoryDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

/** True when a memory has stored attachments (from media endpoint or media flag). */
export function hasMedia(memory) {
  return Boolean(memory?.hasMediaAttachment) || (Array.isArray(memory?.media) && memory.media.length > 0);
}

/** Browse/filter the user's loaded memories (LM-244). */
export function filterMemories(memories = [], filters = {}) {
  const query = String(filters.query ?? '').trim().toLowerCase();
  const { categoryId, tagId, favoritesOnly, dateFrom, dateTo, media } = filters;

  return memories.filter((memory) => {
    if (query) {
      const haystack = [memory.title, memory.description, memory.location]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    if (categoryId && memory.categoryId !== categoryId) return false;
    if (tagId && !(memory.tagIds ?? []).includes(tagId)) return false;
    if (favoritesOnly && !memory.isFavorite) return false;

    const day = memoryDateKey(memory.date);
    if (dateFrom && (!day || day < dateFrom)) return false;
    if (dateTo && (!day || day > dateTo)) return false;

    if (media === 'with' && !hasMedia(memory)) return false;
    if (media === 'without' && hasMedia(memory)) return false;
    return true;
  });
}

/** Sort memories without mutating the input array; undated memories go last. */
export function sortMemories(memories = [], sortBy = 'newest') {
  const time = (memory) => {
    const raw = memory.date || memory.createdAt;
    if (!raw) return null;
    const value = new Date(raw).getTime();
    return Number.isNaN(value) ? null : value;
  };
  const byTime = (a, b, descending) => {
    const ta = time(a);
    const tb = time(b);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return descending ? tb - ta : ta - tb;
  };

  const sorted = [...memories];
  switch (sortBy) {
    case 'oldest':
      return sorted.sort((a, b) => byTime(a, b, false));
    case 'title':
      return sorted.sort((a, b) => String(a.title ?? '').localeCompare(String(b.title ?? '')));
    case 'favorites':
      return sorted.sort(
        (a, b) =>
          Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || byTime(a, b, true),
      );
    case 'newest':
    default:
      return sorted.sort((a, b) => byTime(a, b, true));
  }
}
