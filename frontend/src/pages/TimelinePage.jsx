import { TIMELINE_VIEW_OPTIONS } from '@life-memory/shared';
import { CalendarDays, ChevronLeft, ChevronRight, Heart, History, MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import {
  dayOfMonth,
  formatBucketLabel,
  formatMemoryMoment,
  formatMonthDay,
  formatPeriodLabel,
  formatYearsAgo,
  parseTimelineJump,
  resolveTimelineParams,
  stepTimelinePeriod,
  todayCalendarDay,
} from '../lib/timeline.js';

/**
 * Timeline page (LM-250..LM-253).
 *
 * Shows the signed-in user's memories in Day, Week, Month and Year views,
 * remembers the view/date in the URL, jumps straight to a date or year, and
 * surfaces earlier-year memories from the same month-day ("On this day").
 * The API is owner-scoped, so only the current user's memories can appear.
 */
export function TimelinePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayCalendarDay();
  const { view, date, anchorDay } = resolveTimelineParams(searchParams, today);

  const [reloadKey, setReloadKey] = useState(0);
  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState('');
  const [years, setYears] = useState([]);

  // Responses are tagged with the request they belong to, so the previous
  // period's memories never flash while the next period is loading.
  const timelineKey = `${view}:${date}:${reloadKey}`;
  const [timelineState, setTimelineState] = useState({
    key: '',
    data: null,
    loading: true,
    error: '',
  });

  const onThisDayKey = `${date}:${reloadKey}`;
  const [onThisDayState, setOnThisDayState] = useState({
    key: '',
    data: null,
    loading: true,
    error: '',
  });

  useEffect(() => {
    let active = true;
    const key = timelineKey;
    setTimelineState((current) => ({ ...current, key, loading: true, error: '' }));

    api
      .get('/api/timeline', { params: { view, date } })
      .then(({ data: payload }) => {
        if (active) setTimelineState({ key, data: payload, loading: false, error: '' });
      })
      .catch((err) => {
        if (active) {
          setTimelineState({
            key,
            data: null,
            loading: false,
            error: apiErrorMessage(err, 'Could not load your timeline.'),
          });
        }
      });

    return () => {
      active = false;
    };
  }, [timelineKey, view, date]);

  // On This Day is independent of the active view: it follows the date's
  // month-day across earlier years (LM-253).
  useEffect(() => {
    let active = true;
    const key = onThisDayKey;
    setOnThisDayState((current) => ({ ...current, key, loading: true, error: '' }));

    api
      .get('/api/on-this-day', { params: { date } })
      .then(({ data: payload }) => {
        if (active) setOnThisDayState({ key, data: payload, loading: false, error: '' });
      })
      .catch((err) => {
        if (active) {
          setOnThisDayState({
            key,
            data: null,
            loading: false,
            error: apiErrorMessage(err, 'Could not load memories from earlier years.'),
          });
        }
      });

    return () => {
      active = false;
    };
  }, [onThisDayKey, date]);

  // Years that contain at least one memory, for one-click year jumps (LM-252).
  // This is a convenience layer: if it fails, the date/year input still works.
  useEffect(() => {
    let active = true;
    api
      .get('/api/timeline/years')
      .then(({ data: payload }) => {
        if (active) setYears(Array.isArray(payload?.years) ? payload.years : []);
      })
      .catch(() => {
        if (active) setYears([]);
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  const timelineLoading = timelineState.key !== timelineKey || timelineState.loading;
  const timeline = timelineLoading ? null : timelineState.data;
  const timelineError = timelineLoading ? '' : timelineState.error;

  const onThisDayLoading =
    onThisDayState.key !== onThisDayKey || onThisDayState.loading;
  const onThisDay = onThisDayLoading ? null : onThisDayState.data;
  const onThisDayError = onThisDayLoading ? '' : onThisDayState.error;

  function updateParams(nextView, nextDate, nextAnchorDay) {
    const next = { view: nextView, date: nextDate };
    if (
      (nextView === 'month' || nextView === 'year') &&
      nextAnchorDay !== dayOfMonth(nextDate)
    ) {
      next.anchorDay = String(nextAnchorDay);
    }
    setSearchParams(next);
  }

  function changeView(nextView) {
    if (nextView === view) return;
    setJumpError('');
    const nextAnchorDay =
      nextView === 'day' || nextView === 'week' ? dayOfMonth(date) : anchorDay;
    updateParams(nextView, date, nextAnchorDay);
  }

  function stepPeriod(amount) {
    setJumpError('');
    const next = stepTimelinePeriod(view, date, amount, anchorDay);
    updateParams(view, next.date, next.anchorDay);
  }

  function goToToday() {
    setJumpError('');
    updateParams(view, today, dayOfMonth(today));
  }

  function jumpToYear(year) {
    setJumpError('');
    updateParams('year', `${String(year).padStart(4, '0')}-01-01`, 1);
  }

  function handleJump(event) {
    event.preventDefault();
    const result = parseTimelineJump(jumpInput, view);
    if (result.status !== 'valid') {
      setJumpError(result.error);
      return;
    }
    setJumpError('');
    setJumpInput('');
    updateParams(result.view, result.date, dayOfMonth(result.date));
  }

  function retry() {
    setReloadKey((key) => key + 1);
  }

  const periodLabel = formatPeriodLabel(view, date, today);
  const emptyScope = view === 'day' ? 'on this day' : `in this ${view}`;
  const total = timeline?.total ?? 0;
  const buckets = (timeline?.buckets ?? []).filter(
    (bucket) => bucket.count > 0 && bucket.memories.length > 0,
  );

  let summary = '';
  if (timelineLoading) summary = 'Loading your memories…';
  else if (!timelineError && timeline) {
    summary = `${total} ${total === 1 ? 'memory' : 'memories'} ${emptyScope}`;
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">Timeline</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
          Walk through your memories
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Look back day by day, week by week, month by month or year by year — only from your own
          memories.
        </p>
      </header>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div role="group" aria-label="Timeline view">
            <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200">
              View
            </span>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-surface-100 p-1 dark:bg-white/10">
              {TIMELINE_VIEW_OPTIONS.map((option) => {
                const active = view === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => changeView(option.value)}
                    className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${
                      active
                        ? 'bg-surface-0 text-brand-700 shadow-sm dark:bg-brand-500/25 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleJump} noValidate className="w-full lg:w-96">
            <label
              htmlFor="timeline-jump"
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Jump to date or year
            </label>
            <div className="flex items-start gap-2">
              <Input
                id="timeline-jump"
                icon={CalendarDays}
                placeholder={view === 'year' ? 'Year, e.g. 2025' : 'YYYY-MM-DD or year'}
                autoComplete="off"
                value={jumpInput}
                error={jumpError}
                onChange={(event) => {
                  setJumpInput(event.target.value);
                  if (jumpError) setJumpError('');
                }}
                className="min-w-0 flex-1"
              />
              <Button type="submit" className="shrink-0">
                Jump
              </Button>
            </div>
          </form>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-slate-200/70 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-white/10">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={`Previous ${view}`}
              title={`Previous ${view}`}
              onClick={() => stepPeriod(-1)}
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </Button>
            <h2
              aria-live="polite"
              className="min-w-0 flex-1 text-center text-base font-semibold text-slate-900 sm:min-w-64 sm:flex-none sm:text-lg dark:text-white"
            >
              {periodLabel}
            </h2>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={`Next ${view}`}
              title={`Next ${view}`}
              onClick={() => stepPeriod(1)}
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </Button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={goToToday}
            disabled={date === today}
          >
            <CalendarDays className="size-4" aria-hidden="true" />
            Today
          </Button>
        </div>

        {years.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-4 dark:border-white/10">
            <span className="text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
              Years with memories
            </span>
            {years.map(({ year, count }) => {
              const yearLabel = String(year).padStart(4, '0');
              const active = view === 'year' && date.slice(0, 4) === yearLabel;
              return (
                <button
                  key={yearLabel}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${yearLabel}: ${count} ${count === 1 ? 'memory' : 'memories'}`}
                  title={`${count} ${count === 1 ? 'memory' : 'memories'} in ${yearLabel}`}
                  onClick={() => jumpToYear(year)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${
                    active
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-200'
                      : 'border-slate-200 bg-surface-0 text-slate-600 hover:bg-surface-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5'
                  }`}
                >
                  {yearLabel}
                </button>
              );
            })}
          </div>
        ) : null}
      </Card>

      {summary ? (
        <p className="text-sm text-slate-500 dark:text-slate-400" aria-live="polite">
          {summary}
        </p>
      ) : null}

      {timelineLoading ? (
        <Card
          role="status"
          className="p-8 text-center text-sm text-slate-500 dark:text-slate-400"
        >
          Loading your timeline…
        </Card>
      ) : timelineError ? (
        <Alert tone="error">
          <p>{timelineError}</p>
          <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={retry}>
            Try again
          </Button>
        </Alert>
      ) : buckets.length === 0 ? (
        <Card className="p-8 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <CalendarDays className="size-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No memories {emptyScope}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Nothing was saved {emptyScope} yet. Step to another {view} or switch views above.
          </p>
          <Link
            to="/dashboard"
            className="mt-5 inline-flex text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-300"
          >
            Back to your dashboard
          </Link>
        </Card>
      ) : view === 'day' ? (
        <MemoryList memories={buckets[0].memories} />
      ) : (
        <div className="space-y-5">
          {buckets.map((bucket) => (
            <section key={bucket.key} aria-labelledby={`timeline-bucket-${bucket.key}`}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3
                  id={`timeline-bucket-${bucket.key}`}
                  className="text-sm font-semibold text-slate-700 dark:text-slate-200"
                >
                  {formatBucketLabel(view, bucket)}
                </h3>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {bucket.count} {bucket.count === 1 ? 'memory' : 'memories'}
                </span>
              </div>
              <MemoryList memories={bucket.memories} />
            </section>
          ))}
        </div>
      )}

      <OnThisDayPanel
        date={date}
        groups={onThisDay?.groups ?? []}
        loading={onThisDayLoading}
        error={onThisDayError}
        onRetry={retry}
      />
    </div>
  );
}

function MemoryList({ memories }) {
  return (
    <Card className="overflow-hidden">
      <ul className="divide-y divide-slate-200/80 dark:divide-white/10">
        {memories.map((memory) => {
          const moment = formatMemoryMoment(memory.date ?? memory.createdAt);
          return (
            <li key={memory.id} className="px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="min-w-0 text-base font-semibold text-slate-900 dark:text-white">
                  {memory.title}
                </h4>
                {memory.isFavorite ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-600 dark:bg-accent-500/15 dark:text-accent-300">
                    <Heart className="size-3.5 fill-current" aria-hidden="true" />
                    Favorite
                  </span>
                ) : null}
              </div>

              {moment || memory.location ? (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {moment ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="size-3.5" aria-hidden="true" />
                      {moment}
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
                <p className="mt-2 line-clamp-3 text-sm text-slate-600 dark:text-slate-300">
                  {memory.description}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function OnThisDayPanel({ date, groups, loading, error, onRetry }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-accent-600 dark:bg-accent-500/15 dark:text-accent-300">
          <History className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">On this day</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Memories from {formatMonthDay(date)} in earlier years.
          </p>
        </div>
      </div>

      <div className="mt-4">
        {loading ? (
          <p role="status" className="text-sm text-slate-500 dark:text-slate-400">
            Looking back through earlier years…
          </p>
        ) : error ? (
          <Alert tone="error">
            <p>{error}</p>
            <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
              Try again
            </Button>
          </Alert>
        ) : groups.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Nothing saved on this day in earlier years yet.
          </p>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <section key={group.year} aria-labelledby={`on-this-day-${group.year}`}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <h3
                    id={`on-this-day-${group.year}`}
                    className="text-sm font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {group.year}
                  </h3>
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
                    {formatYearsAgo(group.yearsAgo)}
                  </span>
                </div>
                <MemoryList memories={group.memories} />
              </section>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
