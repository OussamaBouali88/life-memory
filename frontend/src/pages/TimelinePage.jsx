import { CalendarDays, ChevronLeft, ChevronRight, Heart, MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import {
  addCalendarDays,
  formatDayLabel,
  formatMemoryMoment,
  todayCalendarDay,
} from '../lib/timeline.js';

/**
 * Timeline page (LM-250).
 *
 * Shows the signed-in user's memories one day at a time, with previous/next
 * day and Today navigation plus loading, error/retry and empty states. The
 * API is owner-scoped, so only the current user's memories can appear.
 */
export function TimelinePage() {
  const today = todayCalendarDay();
  const [date, setDate] = useState(today);
  const [reloadKey, setReloadKey] = useState(0);

  // Responses are tagged with the request they belong to, so the previous
  // day's memories never flash while the next day is loading.
  const timelineKey = `${date}:${reloadKey}`;
  const [timelineState, setTimelineState] = useState({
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
      .get('/api/timeline', { params: { date } })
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
  }, [timelineKey, date]);

  const timelineLoading = timelineState.key !== timelineKey || timelineState.loading;
  const timeline = timelineLoading ? null : timelineState.data;
  const timelineError = timelineLoading ? '' : timelineState.error;

  function stepDay(amount) {
    setDate((current) => addCalendarDays(current, amount));
  }

  function goToToday() {
    setDate(today);
  }

  function retry() {
    setReloadKey((key) => key + 1);
  }

  const dayLabel = formatDayLabel(date, today);
  const total = timeline?.total ?? 0;
  const memories = timeline?.buckets?.[0]?.memories ?? [];

  let summary = '';
  if (timelineLoading) summary = 'Loading your memories…';
  else if (!timelineError && timeline) {
    summary = `${total} ${total === 1 ? 'memory' : 'memories'} on this day`;
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">Timeline</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
          Walk through your memories
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Look back at your memories day by day — only your own moments, in one calm place.
        </p>
      </header>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label="Previous day"
              title="Previous day"
              onClick={() => stepDay(-1)}
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </Button>
            <h2
              aria-live="polite"
              className="min-w-0 flex-1 text-center text-base font-semibold text-slate-900 sm:min-w-64 sm:flex-none sm:text-lg dark:text-white"
            >
              {dayLabel}
            </h2>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label="Next day"
              title="Next day"
              onClick={() => stepDay(1)}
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
      ) : memories.length === 0 ? (
        <Card className="p-8 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <CalendarDays className="size-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No memories on this day
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Nothing was saved on this day yet. Step to another day or come back later.
          </p>
          <Link
            to="/dashboard"
            className="mt-5 inline-flex text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-300"
          >
            Back to your dashboard
          </Link>
        </Card>
      ) : (
        <MemoryList memories={memories} />
      )}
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
