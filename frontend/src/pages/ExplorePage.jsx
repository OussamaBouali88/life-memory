import {
  SEARCH_MEDIA_TYPE_OPTIONS,
  SEARCH_MODE_OPTIONS,
  SEARCH_SORT_OPTIONS,
} from '@life-memory/shared';
import { CalendarDays, Heart, History, MapPin, Search, Shuffle, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import { fetchAllPages } from '../lib/categories.js';
import {
  exploreYearRange,
  groupMemoriesByYear,
  pickRandomMemory,
} from '../lib/explore.js';
import { buildSearchParams } from '../lib/search.js';
import { formatMemoryMoment, formatYearsAgo } from '../lib/timeline.js';

const PAGE_SIZE = 10;

const INITIAL_FILTERS = {
  q: '',
  mode: 'natural',
  categoryId: '',
  tagIds: [],
  dateFrom: '',
  dateTo: '',
  mediaType: '',
  sort: 'relevance',
  page: 1,
  limit: PAGE_SIZE,
};

const labelClass =
  'mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200';
const selectClass =
  'h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200 dark:border-white/15 dark:bg-surface-50 dark:text-slate-100 dark:focus:border-brand-400 dark:focus:ring-brand-500/30';

function FieldError({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">
      {message}
    </p>
  );
}

/** Explore screen: search memories and filter/sort the results (LM-258/259). */
export function ExplorePage() {
  const [queryInput, setQueryInput] = useState('');
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [fieldErrors, setFieldErrors] = useState({});
  const [response, setResponse] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);
  const [filterMetaError, setFilterMetaError] = useState('');
  const [allMemories, setAllMemories] = useState(null);
  const [rediscoverLoading, setRediscoverLoading] = useState(true);
  const [rediscoverError, setRediscoverError] = useState('');
  const [rediscoverRetry, setRediscoverRetry] = useState(0);
  const [onThisDayState, setOnThisDayState] = useState({
    loading: true,
    error: '',
    groups: [],
    total: 0,
  });
  const [onThisDayRetry, setOnThisDayRetry] = useState(0);
  const [featuredId, setFeaturedId] = useState(null);

  // On This Day comes from the shared timeline endpoint (LM-253) so undated
  // memories use their saved date and years stay newest-first.
  useEffect(() => {
    let active = true;
    setOnThisDayState((current) => ({ ...current, loading: true, error: '' }));

    api
      .get('/api/on-this-day')
      .then(({ data }) => {
        if (!active) return;
        setOnThisDayState({
          loading: false,
          error: '',
          groups: Array.isArray(data?.groups) ? data.groups : [],
          total: Number(data?.total ?? 0),
        });
      })
      .catch((err) => {
        if (!active) return;
        setOnThisDayState({
          loading: false,
          error: apiErrorMessage(err, 'Could not load memories from earlier years.'),
          groups: [],
          total: 0,
        });
      });

    return () => {
      active = false;
    };
  }, [onThisDayRetry]);

  // Rediscovery (LM-254) needs the full account history, not just one search page.
  useEffect(() => {
    let active = true;
    setRediscoverLoading(true);
    setRediscoverError('');

    fetchAllPages((path, config) => api.get(path, config), '/api/memories', 'memories')
      .then((list) => {
        if (active) setAllMemories(list);
      })
      .catch((err) => {
        if (!active) return;
        setAllMemories([]);
        setRediscoverError(
          apiErrorMessage(err, 'Could not load your memories for rediscovery.'),
        );
      })
      .finally(() => {
        if (active) setRediscoverLoading(false);
      });

    return () => {
      active = false;
    };
  }, [rediscoverRetry]);

  useEffect(() => {
    let active = true;

    Promise.all([
      api.get('/api/categories', { params: { limit: 100 } }),
      api.get('/api/tags', { params: { limit: 100 } }),
    ])
      .then(([categoriesResponse, tagsResponse]) => {
        if (!active) return;
        setCategories(categoriesResponse.data.categories ?? []);
        setTags(tagsResponse.data.tags ?? []);
      })
      .catch(() => {
        if (active) setFilterMetaError('Could not load categories and tags.');
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const built = buildSearchParams(filters);
    if (built.status !== 'valid') {
      setFieldErrors(built.errors);
      setLoading(false);
      return undefined;
    }

    setFieldErrors({});
    let active = true;
    setLoading(true);
    setError('');
    api
      .get('/api/search', { params: built.params })
      .then(({ data }) => {
        if (active) setResponse(data);
      })
      .catch((err) => {
        if (active) setError(apiErrorMessage(err, 'Could not search your memories.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filters, retryKey]);

  function submitSearch(event) {
    event.preventDefault();
    const next = { ...filters, q: queryInput.trim(), page: 1 };
    const built = buildSearchParams(next);
    if (built.status !== 'valid') {
      setFieldErrors(built.errors);
      return;
    }
    setFieldErrors({});
    setFilters(next);
  }

  function clearQuery() {
    setQueryInput('');
    setFieldErrors({});
    setFilters((current) => ({ ...current, q: '', page: 1 }));
  }

  function updateFilters(patch) {
    setFieldErrors({});
    setFilters((current) => ({ ...current, ...patch, page: 1 }));
  }

  function toggleTag(tagId) {
    setFieldErrors({});
    setFilters((current) => ({
      ...current,
      tagIds: current.tagIds.includes(tagId)
        ? current.tagIds.filter((id) => id !== tagId)
        : [...current.tagIds, tagId],
      page: 1,
    }));
  }

  function clearFilters() {
    setFieldErrors({});
    setFilters((current) => ({
      ...current,
      categoryId: '',
      tagIds: [],
      dateFrom: '',
      dateTo: '',
      mediaType: '',
      sort: 'relevance',
      page: 1,
    }));
  }

  function surpriseMe() {
    const pool = allMemories ?? [];
    if (pool.length === 0) return;
    let pick = pickRandomMemory(pool);
    if (pool.length > 1 && pick?.id === featuredId) {
      pick = pickRandomMemory(pool.filter((memory) => memory.id !== featuredId));
    }
    setFeaturedId(pick?.id ?? null);
  }

  function browseYear(year) {
    const range = exploreYearRange(year);
    if (!range) return;
    updateFilters(range);
    if (typeof document !== 'undefined') {
      document.getElementById('explore-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]));

  const memoryList = allMemories ?? [];
  const onThisDayMemories = onThisDayState.groups.flatMap((group) =>
    (group.memories ?? []).map((memory) => ({
      ...memory,
      yearsAgo: group.yearsAgo,
    })),
  );
  const yearGroups = groupMemoriesByYear(memoryList);
  const featuredMemory = featuredId
    ? (memoryList.find((memory) => memory.id === featuredId) ?? null)
    : null;
  const activeYear =
    yearGroups.find(
      (group) =>
        filters.dateFrom === `${group.year}-01-01` &&
        filters.dateTo === `${group.year}-12-31`,
    )?.year ?? null;

  const results = response?.results ?? [];
  const total = response?.total ?? 0;
  const page = response?.page ?? filters.page;
  const limit = response?.limit ?? filters.limit;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const showScores = Boolean(response?.query);

  let summary = '';
  if (loading) summary = 'Searching your memories…';
  else if (!error && response) {
    summary =
      total === 0
        ? 'No memories found'
        : `${total} ${total === 1 ? 'memory' : 'memories'} found`;
  }

  const intent = response?.intent;
  const intentHints = intent
    ? [
        ...(intent.dates ?? []).map((range) => range.label),
        ...(intent.categories ?? []).map((category) => category.name),
        ...(intent.tags ?? []).map((tag) => tag.name),
        ...(intent.keywords ?? []),
      ].filter(Boolean)
    : [];

  return (
    <div className="space-y-5">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">
          Explore My Past
        </p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
          Rediscover your memories
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Revisit moments from previous years, jump into a chapter by year, or ask a question and
          filter by keyword, category, tag, date or media type — only from your own memories.
        </p>
      </header>

      <section aria-labelledby="rediscover-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="rediscover-heading"
              className="text-lg font-semibold text-slate-900 dark:text-white"
            >
              Rediscover your past
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              A few ways back into the moments you have already saved.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={surpriseMe}
            disabled={rediscoverLoading || memoryList.length === 0}
            className="shrink-0"
          >
            <Shuffle className="size-4" aria-hidden="true" />
            Surprise me
          </Button>
        </div>

        {rediscoverError ? (
          <Alert tone="error">
            <span className="flex flex-wrap items-center gap-3">
              {rediscoverError}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRediscoverRetry((key) => key + 1)}
              >
                Try again
              </Button>
            </span>
          </Alert>
        ) : rediscoverLoading ? (
          <Card className="p-5 text-sm text-slate-500 dark:text-slate-400">
            Gathering your moments…
          </Card>
        ) : memoryList.length === 0 ? (
          <Card className="p-5 text-sm text-slate-500 dark:text-slate-400">
            No memories to rediscover yet. Once you save memories with dates, they will resurface
            here on this day, by year, and in random picks.
          </Card>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <History className="size-4 text-brand-500 dark:text-brand-300" aria-hidden="true" />
                    On this day
                  </h3>
                  {!onThisDayState.loading ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {onThisDayState.total}{' '}
                      {onThisDayState.total === 1 ? 'memory' : 'memories'}
                    </span>
                  ) : null}
                </div>
                {onThisDayState.loading ? (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                    Looking back through earlier years…
                  </p>
                ) : onThisDayState.error ? (
                  <Alert tone="error">
                    <span className="flex flex-wrap items-center gap-3">
                      {onThisDayState.error}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setOnThisDayRetry((key) => key + 1)}
                      >
                        Try again
                      </Button>
                    </span>
                  </Alert>
                ) : onThisDayMemories.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                    No memories from this day in previous years yet.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {onThisDayMemories.slice(0, 4).map((memory) => (
                      <li
                        key={memory.id}
                        className="rounded-xl border border-slate-200 bg-surface-50 p-3 dark:border-white/10 dark:bg-white/5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 text-sm font-semibold text-slate-900 dark:text-white">
                            {memory.title}
                          </p>
                          <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
                            {formatYearsAgo(memory.yearsAgo)}
                          </span>
                        </div>
                        {formatMemoryMoment(memory.date ?? memory.createdAt) ? (
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {formatMemoryMoment(memory.date ?? memory.createdAt)}
                          </p>
                        ) : null}
                        {memory.description ? (
                          <p className="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">
                            {memory.description}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                {onThisDayState.total > 4 ? (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    Showing 4 of {onThisDayState.total} memories from this day.
                  </p>
                ) : null}
              </Card>

              <Card className="p-5">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <CalendarDays className="size-4 text-brand-500 dark:text-brand-300" aria-hidden="true" />
                  Memories by year
                </h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Pick a year to browse everything you saved from it.
                </p>
                {yearGroups.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                    Add dates to your memories to browse them by year.
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {yearGroups.map(({ year, memories }) => {
                      const selected = activeYear === year;
                      return (
                        <button
                          key={year}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => browseYear(year)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${
                            selected
                              ? 'border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-200'
                              : 'border-slate-200 bg-surface-0 text-slate-600 hover:bg-surface-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5'
                          }`}
                        >
                          {year}
                          <span
                            className={`rounded-full px-1.5 text-xs ${
                              selected
                                ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100'
                                : 'bg-surface-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                            }`}
                          >
                            {memories.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {activeYear ? (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    Browsing {activeYear}. Clear the date filters below to see all years again.
                  </p>
                ) : null}
              </Card>
            </div>

            {featuredMemory ? (
              <Card className="border border-brand-200 bg-brand-50/60 p-5 dark:border-brand-500/30 dark:bg-brand-500/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-brand-700 uppercase dark:text-brand-200">
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    A random memory
                  </p>
                  <button
                    type="button"
                    onClick={surpriseMe}
                    className="text-xs font-semibold text-brand-700 underline-offset-2 hover:underline dark:text-brand-200"
                  >
                    Show another
                  </button>
                </div>
                <h3 className="mt-2 text-lg font-semibold text-slate-900 dark:text-white">
                  {featuredMemory.title}
                </h3>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {featuredMemory.date ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="size-3.5" aria-hidden="true" />
                      {formatMemoryMoment(featuredMemory.date)}
                    </span>
                  ) : null}
                  {featuredMemory.location ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" aria-hidden="true" />
                      {featuredMemory.location}
                    </span>
                  ) : null}
                  {featuredMemory.categoryId && categoryNames.get(featuredMemory.categoryId) ? (
                    <span className="inline-flex items-center gap-1">
                      {categoryNames.get(featuredMemory.categoryId)}
                    </span>
                  ) : null}
                </p>
                {featuredMemory.description ? (
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                    {featuredMemory.description}
                  </p>
                ) : null}
                {(featuredMemory.tagIds ?? []).length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(featuredMemory.tagIds ?? [])
                      .map((tagId) => tagNames.get(tagId))
                      .filter(Boolean)
                      .map((name) => (
                        <span
                          key={name}
                          className="inline-flex items-center rounded-full bg-white/70 px-2 py-0.5 text-xs text-slate-600 dark:bg-white/10 dark:text-slate-300"
                        >
                          {name}
                        </span>
                      ))}
                  </div>
                ) : null}
              </Card>
            ) : null}
          </>
        )}
      </section>

      <Card className="p-4 sm:p-5">
        <form onSubmit={submitSearch} noValidate className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                id="search-query"
                label="Search your memories"
                icon={Search}
                placeholder="Try a place, person or feeling…"
                value={queryInput}
                aria-invalid={fieldErrors.q ? 'true' : undefined}
                onChange={(event) => {
                  setQueryInput(event.target.value);
                  if (fieldErrors.q) {
                    setFieldErrors(({ q: _q, ...rest }) => rest);
                  }
                }}
              />
              <FieldError message={fieldErrors.q} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" loading={loading} className="shrink-0">
                {!loading ? <Search className="size-4" aria-hidden="true" /> : null}
                Search
              </Button>
              {filters.q ? (
                <Button type="button" variant="ghost" onClick={clearQuery} className="shrink-0">
                  Clear
                </Button>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="search-mode" className={labelClass}>
                Search mode
              </label>
              <select
                id="search-mode"
                value={filters.mode}
                onChange={(event) => updateFilters({ mode: event.target.value })}
                className={selectClass}
              >
                {SEARCH_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.mode} />
            </div>

            <div>
              <label htmlFor="search-category" className={labelClass}>
                Category
              </label>
              <select
                id="search-category"
                value={filters.categoryId}
                onChange={(event) => updateFilters({ categoryId: event.target.value })}
                className={selectClass}
              >
                <option value="">All categories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.categoryId} />
            </div>

            <div>
              <label htmlFor="search-sort" className={labelClass}>
                Sort by
              </label>
              <select
                id="search-sort"
                value={filters.sort}
                onChange={(event) => updateFilters({ sort: event.target.value })}
                className={selectClass}
              >
                {SEARCH_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.sort} />
            </div>

            <div>
              <label htmlFor="search-date-from" className={labelClass}>
                From
              </label>
              <input
                id="search-date-from"
                type="date"
                value={filters.dateFrom}
                onChange={(event) => updateFilters({ dateFrom: event.target.value })}
                className={selectClass}
              />
              <FieldError message={fieldErrors.dateFrom} />
            </div>

            <div>
              <label htmlFor="search-date-to" className={labelClass}>
                To
              </label>
              <input
                id="search-date-to"
                type="date"
                value={filters.dateTo}
                onChange={(event) => updateFilters({ dateTo: event.target.value })}
                className={selectClass}
              />
              <FieldError message={fieldErrors.dateTo} />
            </div>

            <div>
              <label htmlFor="search-media-type" className={labelClass}>
                Media type
              </label>
              <select
                id="search-media-type"
                value={filters.mediaType}
                onChange={(event) => updateFilters({ mediaType: event.target.value })}
                className={selectClass}
              >
                {SEARCH_MEDIA_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.mediaType} />
            </div>
          </div>

          <fieldset>
            <legend className={labelClass}>Tags</legend>
            {filterMetaError ? (
              <p className="text-sm text-amber-700 dark:text-amber-300">{filterMetaError}</p>
            ) : tags.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">No tags yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => {
                  const checked = filters.tagIds.includes(tag.id);
                  return (
                    <label
                      key={tag.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition focus-within:ring-2 focus-within:ring-brand-500 ${
                        checked
                          ? 'border-brand-500 bg-brand-50 font-medium text-brand-700 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-200'
                          : 'border-slate-200 bg-surface-0 text-slate-600 hover:bg-surface-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() => toggleTag(tag.id)}
                      />
                      {tag.name}
                    </label>
                  );
                })}
              </div>
            )}
            <FieldError message={fieldErrors.tagIds} />
          </fieldset>

          <FieldError message={fieldErrors.form} />

          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        </form>
      </Card>

      <div id="explore-results" className="scroll-mt-24 space-y-1">
        <p className="text-sm text-slate-500 dark:text-slate-400" aria-live="polite">
          {summary}
        </p>
        {intentHints.length > 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Understood: {intentHints.join(' · ')}
          </p>
        ) : null}
      </div>

      {loading ? (
        <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Searching your memories…
        </Card>
      ) : error ? (
        <Alert tone="error">
          <p>{error}</p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => setRetryKey((key) => key + 1)}
          >
            Retry
          </Button>
        </Alert>
      ) : results.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <Search className="size-6" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
            No memories found
          </p>
          <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Try a different search, loosen your filters, or clear them to see more memories.
          </p>
          <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={clearFilters}>
            Clear filters
          </Button>
        </Card>
      ) : (
        <div className="space-y-4">
          <ul className="space-y-3">
            {results.map((memory) => {
              const categoryName = memory.categoryId
                ? categoryNames.get(memory.categoryId)
                : null;
              const tagNamesList = (memory.tagIds ?? [])
                .map((tagId) => tagNames.get(tagId))
                .filter(Boolean);

              return (
                <li key={memory.id}>
                  <Card className="p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="min-w-0 text-base font-semibold text-slate-900 dark:text-white">
                        {memory.title}
                      </h2>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {memory.isFavorite ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-600 dark:bg-accent-500/15 dark:text-accent-300">
                            <Heart className="size-3.5 fill-current" aria-hidden="true" />
                            Favorite
                          </span>
                        ) : null}
                        {showScores && typeof memory.score === 'number' ? (
                          <span className="inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
                            {Math.round(memory.score * 100)}% match
                          </span>
                        ) : null}
                        {memory.source === 'semantic' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                            <Sparkles className="size-3" aria-hidden="true" />
                            Semantic match
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {memory.date || memory.location ? (
                      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        {memory.date ? (
                          <span className="inline-flex items-center gap-1">
                            <CalendarDays className="size-3.5" aria-hidden="true" />
                            {formatMemoryMoment(memory.date)}
                          </span>
                        ) : null}
                        {memory.location ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3.5" aria-hidden="true" />
                            {memory.location}
                          </span>
                        ) : null}
                      </p>
                    ) : null}

                    {memory.description ? (
                      <p className="mt-2 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">
                        {memory.description}
                      </p>
                    ) : null}

                    {categoryName || tagNamesList.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {categoryName ? (
                          <span className="inline-flex items-center rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 dark:border-white/10 dark:text-slate-300">
                            {categoryName}
                          </span>
                        ) : null}
                        {tagNamesList.map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center rounded-full bg-surface-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-white/10 dark:text-slate-300"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>

          {total > limit ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Page {page} of {totalPages}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1 || loading}
                  onClick={() => setFilters((current) => ({ ...current, page: page - 1 }))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages || loading}
                  onClick={() => setFilters((current) => ({ ...current, page: page + 1 }))}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
