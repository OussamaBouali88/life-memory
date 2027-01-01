import {
  CalendarDays,
  Hash,
  Image,
  MapPin,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FavoriteButton } from '../components/FavoriteButton.jsx';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import { favoriteCounts } from '../lib/favorites.js';
import { fetchMediaMemoryIds } from '../lib/media.js';
import {
  fetchAllPages,
  filterMemories,
  hasMedia,
  memoryDateKey,
  sortMemories,
} from '../lib/memories.js';

const labelClass = 'mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200';
const selectClass =
  'h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200 dark:border-white/15 dark:bg-surface-50 dark:text-slate-100 dark:focus:border-brand-400 dark:focus:ring-brand-500/30';
const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const byName = (a, b) => a.name.localeCompare(b.name);

const emptyFilters = {
  query: '',
  categoryId: '',
  tagId: '',
  favoritesOnly: false,
  dateFrom: '',
  dateTo: '',
  media: 'all',
  sortBy: 'newest',
};

/**
 * My Memories (LM-244): browse, search, filter and manage saved memories,
 * including favorite marking (LM-246).
 */
export function MemoriesPage() {
  const [memories, setMemories] = useState([]);
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState(useLocation().state?.flash ?? null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const get = (path, config) => api.get(path, config);
      const [nextMemories, nextCategories, nextTags, mediaIds] = await Promise.all([
        fetchAllPages(get, '/api/memories', 'memories'),
        fetchAllPages(get, '/api/categories', 'categories'),
        fetchAllPages(get, '/api/tags', 'tags'),
        fetchMediaMemoryIds(api),
      ]);
      setMemories(
        nextMemories.map((memory) => ({
          ...memory,
          hasMediaAttachment: mediaIds.has(memory.id),
        })),
      );
      setCategories(nextCategories.sort(byName));
      setTags(nextTags.sort(byName));
    } catch (error) {
      setLoadError(apiErrorMessage(error, 'Could not load your memories.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, retryKey]);

  function setFilter(name, value) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  const counts = useMemo(() => favoriteCounts(memories), [memories]);
  const visible = useMemo(
    () => sortMemories(filterMemories(memories, filters), filters.sortBy),
    [memories, filters],
  );
  const categoriesById = useMemo(
    () => Object.fromEntries(categories.map((category) => [category.id, category])),
    [categories],
  );
  const tagsById = useMemo(
    () => Object.fromEntries(tags.map((tag) => [tag.id, tag])),
    [tags],
  );
  const hasActiveFilters =
    Boolean(filters.query) ||
    Boolean(filters.categoryId) ||
    Boolean(filters.tagId) ||
    filters.favoritesOnly ||
    Boolean(filters.dateFrom) ||
    Boolean(filters.dateTo) ||
    filters.media !== 'all';

  async function handleDelete(memory) {
    setFeedback(null);
    if (confirmDelete !== memory.id) {
      setConfirmDelete(memory.id);
      return;
    }

    setDeleting(true);
    try {
      await api.delete(`/api/memories/${memory.id}`);
      setMemories((current) => current.filter((item) => item.id !== memory.id));
      setConfirmDelete(null);
      setFeedback({ tone: 'success', message: `Memory “${memory.title}” deleted.` });
    } catch (error) {
      setFeedback({ tone: 'error', message: apiErrorMessage(error, 'Could not delete this memory.') });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-600 dark:text-brand-300">Your collection</p>
          <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">My Memories</h1>
          <p className="mt-2 text-slate-500 dark:text-slate-400">
            Browse, filter and manage every moment you have saved.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/categories"
            className="inline-flex h-10 items-center rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-surface-100 dark:text-slate-300 dark:hover:bg-white/10"
          >
            Categories
          </Link>
          <Link
            to="/tags"
            className="inline-flex h-10 items-center rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-surface-100 dark:text-slate-300 dark:hover:bg-white/10"
          >
            Tags
          </Link>
          <Button type="button" onClick={() => navigate('/memories/new')}>
            <Plus className="size-4" aria-hidden="true" />
            New memory
          </Button>
        </div>
      </header>

      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      {loadError ? (
        <Alert tone="error">
          <span className="flex flex-wrap items-center gap-3">
            {loadError}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRetryKey((key) => key + 1)}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Try again
            </Button>
          </span>
        </Alert>
      ) : null}

      {loading ? (
        <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading your memories…
        </Card>
      ) : loadError ? null : (
        <>
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Filters
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {counts.total} {counts.total === 1 ? 'memory' : 'memories'} saved ·{' '}
                  {counts.favorites} favorite{counts.favorites === 1 ? '' : 's'}
                </p>
              </div>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setFilters(emptyFilters)}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Input
                label="Search"
                icon={Search}
                placeholder="Title, description or place…"
                value={filters.query}
                onChange={(event) => setFilter('query', event.target.value)}
              />
              <div>
                <label htmlFor="filter-category" className={labelClass}>
                  Category
                </label>
                <select
                  id="filter-category"
                  value={filters.categoryId}
                  onChange={(event) => setFilter('categoryId', event.target.value)}
                  className={selectClass}
                >
                  <option value="">All categories</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="filter-tag" className={labelClass}>
                  Tag
                </label>
                <select
                  id="filter-tag"
                  value={filters.tagId}
                  onChange={(event) => setFilter('tagId', event.target.value)}
                  className={selectClass}
                >
                  <option value="">All tags</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="filter-from" className={labelClass}>
                  Date from
                </label>
                <input
                  id="filter-from"
                  type="date"
                  value={filters.dateFrom}
                  onChange={(event) => setFilter('dateFrom', event.target.value)}
                  className={selectClass}
                />
              </div>
              <div>
                <label htmlFor="filter-to" className={labelClass}>
                  Date to
                </label>
                <input
                  id="filter-to"
                  type="date"
                  value={filters.dateTo}
                  onChange={(event) => setFilter('dateTo', event.target.value)}
                  className={selectClass}
                />
              </div>
              <div>
                <label htmlFor="filter-sort" className={labelClass}>
                  Sort by
                </label>
                <select
                  id="filter-sort"
                  value={filters.sortBy}
                  onChange={(event) => setFilter('sortBy', event.target.value)}
                  className={selectClass}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="favorites">Favorites first</option>
                  <option value="title">Title A–Z</option>
                </select>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={filters.favoritesOnly}
                  onChange={(event) => setFilter('favoritesOnly', event.target.checked)}
                  className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <Star className="size-4 text-amber-500" aria-hidden="true" />
                Favorites only
              </label>
              <div className="flex items-center gap-2">
                <label htmlFor="filter-media" className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Media
                </label>
                <select
                  id="filter-media"
                  value={filters.media}
                  onChange={(event) => setFilter('media', event.target.value)}
                  className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-brand-500 dark:border-white/15 dark:bg-surface-50 dark:text-slate-100"
                >
                  <option value="all">Any</option>
                  <option value="with">With media</option>
                  <option value="without">Without media</option>
                </select>
              </div>
            </div>
          </Card>

          {memories.length === 0 ? (
            <Card className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-surface-50 px-6 py-12 text-center dark:border-white/15 dark:bg-white/5">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-0 text-brand-500 ring-1 ring-slate-200 dark:text-brand-300 dark:ring-white/10">
                <NotebookPen className="size-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
                No memories yet
              </p>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                Capture your first moment and it will show up right here.
              </p>
              <Button type="button" className="mt-5" onClick={() => navigate('/memories/new')}>
                <Plus className="size-4" aria-hidden="true" />
                Create your first memory
              </Button>
            </Card>
          ) : visible.length === 0 ? (
            <Card className="p-8 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                No memories match these filters
              </p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Try a different search or clear the filters above.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={() => setFilters(emptyFilters)}
              >
                Clear filters
              </Button>
            </Card>
          ) : (
            <ul className="space-y-3">
              {visible.map((memory) => {
                const category = memory.categoryId ? categoriesById[memory.categoryId] : null;
                const memoryTags = (memory.tagIds ?? [])
                  .map((id) => tagsById[id])
                  .filter(Boolean);
                const confirming = confirmDelete === memory.id;
                return (
                  <li key={memory.id}>
                    <Card className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={`/memories/${memory.id}`}
                              className="text-lg font-semibold text-slate-900 hover:text-brand-600 dark:text-white dark:hover:text-brand-300"
                            >
                              {memory.title}
                            </Link>
                            {category ? (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200 dark:text-slate-200 dark:ring-white/15"
                              >
                                <span
                                  className="size-2 rounded-full"
                                  style={{ backgroundColor: category.color || '#3b82f6' }}
                                  aria-hidden="true"
                                />
                                {category.name}
                              </span>
                            ) : null}
                            {hasMedia(memory) ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-white/10 dark:text-slate-300">
                                <Image className="size-3" aria-hidden="true" />
                                Media
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                            {memory.date ? (
                              <span className="inline-flex items-center gap-1">
                                <CalendarDays className="size-3.5" aria-hidden="true" />
                                {dateFormatter.format(new Date(memory.date))}
                              </span>
                            ) : null}
                            {memory.location ? (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="size-3.5" aria-hidden="true" />
                                {memory.location}
                              </span>
                            ) : null}
                          </p>
                          {memory.description ? (
                            <p className="mt-2.5 line-clamp-2 text-sm text-slate-600 whitespace-pre-line dark:text-slate-300">
                              {memory.description}
                            </p>
                          ) : null}
                          {memoryTags.length ? (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {memoryTags.map((tag) => (
                                <span
                                  key={tag.id}
                                  className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"
                                >
                                  <Hash className="size-3" aria-hidden="true" />
                                  {tag.name}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1">
                          <FavoriteButton
                            memory={memory}
                            onChange={(updated) =>
                              setMemories((current) =>
                                current.map((item) => (item.id === updated.id ? updated : item)),
                              )
                            }
                          />
                          <Link
                            to={`/memories/${memory.id}?edit=1`}
                            aria-label={`Edit ${memory.title}`}
                            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-surface-100 dark:text-slate-300 dark:hover:bg-white/10"
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                            Edit
                          </Link>
                          {confirming ? (
                            <>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                loading={deleting}
                                onClick={() => handleDelete(memory)}
                              >
                                Confirm
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmDelete(null)}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleDelete(memory)}
                              aria-label={`Delete ${memory.title}`}
                              className="inline-flex size-9 items-center justify-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      {confirming ? (
                        <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">
                          Delete this memory permanently? This cannot be undone.
                        </p>
                      ) : null}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}

          {visible.length > 0 ? (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              Showing {visible.length} of {counts.total} {counts.total === 1 ? 'memory' : 'memories'}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
