import {
  BarChart3,
  CalendarDays,
  Heart,
  Image,
  MailWarning,
  MapPin,
  NotebookPen,
  Plus,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FavoriteButton } from '../components/FavoriteButton.jsx';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import {
  activityWindow,
  buildDashboardStats,
  dashboardPanel,
  recentMemories,
  topCategories,
} from '../lib/dashboard.js';
import { formatMonth } from '../lib/statistics.js';

const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });
const memoryDateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

const STAT_ICONS = {
  memories: NotebookPen,
  favorites: Heart,
  media: Image,
  activeMonths: BarChart3,
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Dashboard (LM-235): personal activity and statistics sourced from real
 * account-scoped endpoints (GET /api/statistics, GET /api/memories).
 */
export function DashboardPage() {
  const { user, resendVerification, refreshUser } = useAuth();
  const [stats, setStats] = useState(null);
  const [memories, setMemories] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsResponse, memoriesResponse] = await Promise.all([
        api.get('/api/statistics'),
        api.get('/api/memories', { params: { page: 1, limit: 5 } }),
      ]);
      setStats(statsResponse.data);
      setMemories(memoriesResponse.data.memories ?? []);
    } catch (err) {
      setStats(null);
      setMemories(null);
      setError(apiErrorMessage(err, 'Could not load your dashboard.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleResend() {
    setResending(true);
    setResendFeedback(null);
    try {
      const result = await resendVerification();
      if (result.alreadyVerified) {
        await refreshUser();
        setResendFeedback({ tone: 'success', message: 'Your email is already verified.' });
      } else if (result.sent) {
        setResendFeedback({
          tone: 'success',
          message: 'A fresh verification link is on its way.',
          devUrl: result.devUrl,
        });
      } else if (result.cooldown) {
        setResendFeedback({
          tone: 'info',
          message: 'We sent one recently — give it a minute before asking again.',
        });
      } else {
        setResendFeedback({
          tone: 'error',
          message: 'We could not send the email. Please try again later.',
        });
      }
    } catch {
      setResendFeedback({
        tone: 'error',
        message: 'We could not send the email. Please try again later.',
      });
    } finally {
      setResending(false);
    }
  }

  function handleFavoriteChange(updated) {
    setMemories((current) =>
      current ? current.map((item) => (item.id === updated.id ? updated : item)) : current,
    );
  }

  const panel = dashboardPanel({ loading, error, stats });
  const statCards = buildDashboardStats(stats);
  const recent = recentMemories(memories, 5);
  const activity = activityWindow(stats?.monthlyActivity, 6);
  const categories = topCategories(stats, 4);
  const maxMonth = Math.max(1, ...activity.map((item) => item.count));
  const maxCategory = Math.max(1, ...categories.map((item) => item.count));

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">
          {greeting()}, {user?.displayName}
        </p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">Your memory space</h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          A calm place to keep the moments that matter — and a clear view of everything you have
          collected so far.
        </p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="size-3.5" aria-hidden="true" />
            Member since{' '}
            {user?.createdAt ? dateFormatter.format(new Date(user.createdAt)) : '—'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <UserRound className="size-3.5" aria-hidden="true" />
            Signed in as {user?.email ?? '—'}
          </span>
        </p>
      </header>

      {user && !user.emailVerified && (
        <section className="rounded-card bg-amber-50 p-4 ring-1 ring-amber-200 sm:p-5 dark:bg-amber-500/10 dark:ring-amber-500/30">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <MailWarning className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  Verify your email address
                </p>
                <p className="mt-0.5 text-sm text-amber-800/90 dark:text-amber-200/80">
                  We sent a confirmation link to{' '}
                  <span className="font-medium break-all">{user.email}</span>. Confirming keeps your
                  account recoverable.
                </p>
                {resendFeedback && (
                  <p
                    className={`mt-2 text-sm font-medium ${
                      resendFeedback.tone === 'success'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : resendFeedback.tone === 'error'
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    {resendFeedback.message}
                    {resendFeedback.devUrl && (
                      <>
                        {' '}
                        <a className="underline break-all" href={resendFeedback.devUrl}>
                          Open the link
                        </a>
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={resending}
              onClick={handleResend}
              className="shrink-0 self-start"
            >
              Resend link
            </Button>
          </div>
        </section>
      )}

      <section className="relative overflow-hidden rounded-card bg-slate-950 p-6 text-white shadow-card sm:p-8">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_10%_0%,rgba(99,102,241,0.5),transparent_45%),radial-gradient(circle_at_95%_100%,rgba(244,63,94,0.35),transparent_45%)]"
          aria-hidden="true"
        />
        <div className="relative max-w-xl">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-brand-100 ring-1 ring-white/15">
            <Heart className="size-3.5" aria-hidden="true" />
            LIFE MEMORY
          </span>
          <h2 className="mt-4 text-2xl font-bold sm:text-3xl">Every memory has a home.</h2>
          <p className="mt-2 text-sm text-slate-300">
            Search the moments you have saved, rediscover older chapters, or ask your assistant a
            question about your own story.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/memories/new"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100"
            >
              <Plus className="size-4" aria-hidden="true" />
              Create a memory
            </Link>
            <Link
              to="/explore"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/20 transition-colors hover:bg-white/15"
            >
              <Sparkles className="size-4" aria-hidden="true" />
              Explore your memories
            </Link>
            <Link
              to="/statistics"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/20 transition-colors hover:bg-white/15"
            >
              <BarChart3 className="size-4" aria-hidden="true" />
              View statistics
            </Link>
          </div>
        </div>
      </section>

      {panel === 'error' ? (
        <Alert tone="error">
          <span className="flex flex-wrap items-center gap-3">
            {error}
            <Button type="button" variant="secondary" size="sm" onClick={load}>
              Try again
            </Button>
          </span>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map(({ key, label, value }) => {
          const Icon = STAT_ICONS[key] ?? NotebookPen;
          return (
            <Card key={key} className="flex items-center gap-4 p-5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  {label}
                </span>
                <span className="mt-0.5 block text-2xl font-bold text-slate-900 dark:text-white">
                  {panel === 'loading' || panel === 'error' ? '—' : value}
                </span>
              </span>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="p-6 lg:col-span-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Recent memories
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                The latest moments you have saved.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              <span className="rounded-full bg-surface-100 px-3 py-1 text-xs font-semibold text-slate-600 dark:bg-white/10 dark:text-slate-300">
                {panel === 'ready' ? `${stats?.totalMemories ?? 0} total` : '—'}
              </span>
              <Link
                to="/memories"
                className="rounded-full bg-surface-100 px-3 py-1 text-xs font-semibold text-slate-600 hover:text-brand-600 dark:bg-white/10 dark:text-slate-300 dark:hover:text-brand-300"
              >
                View all
              </Link>
            </div>
          </div>

          {panel === 'loading' ? (
            <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">Loading memories…</p>
          ) : panel === 'error' ? (
            <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
              Recent memories will appear here once loading succeeds.
            </p>
          ) : recent.length === 0 ? (
            <div className="mt-6 flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-surface-50 px-6 py-10 text-center dark:border-white/15 dark:bg-white/5">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-0 text-brand-500 ring-1 ring-slate-200 dark:text-brand-300 dark:ring-white/10">
                <NotebookPen className="size-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
                No memories yet
              </p>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                Capture your first moment and it will show up right here.
              </p>
              <Link
                to="/memories/new"
                className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
              >
                <Plus className="size-4" aria-hidden="true" />
                Create your first memory
              </Link>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-200 dark:divide-white/10">
              {recent.map((memory) => (
                <li key={memory.id} className="flex items-start gap-3 py-3.5">
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-accent-600 dark:bg-accent-500/15 dark:text-accent-300">
                    <Heart
                      className={`size-4 ${memory.isFavorite ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/memories/${memory.id}`}
                      className="block truncate text-sm font-semibold text-slate-900 hover:text-brand-600 dark:text-white dark:hover:text-brand-300"
                    >
                      {memory.title}
                    </Link>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      {memory.date && (
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays className="size-3.5" aria-hidden="true" />
                          {memoryDateFormatter.format(new Date(memory.date))}
                        </span>
                      )}
                      {memory.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="size-3.5" aria-hidden="true" />
                          {memory.location}
                        </span>
                      )}
                    </p>
                  </div>
                  <FavoriteButton memory={memory} onChange={handleFavoriteChange} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-6 lg:col-span-2">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Your activity</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                A snapshot from your real records.
              </p>
            </div>
            <Link
              to="/statistics"
              className="shrink-0 text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-300"
            >
              Details
            </Link>
          </div>

          {panel === 'loading' ? (
            <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">Calculating activity…</p>
          ) : panel === 'error' ? (
            <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
              Activity is unavailable right now.
            </p>
          ) : (
            <>
              <div className="mt-5">
                <p className="text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  Recent months
                </p>
                {activity.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                    No memory activity yet.
                  </p>
                ) : (
                  <div className="mt-3 flex h-28 items-end gap-2">
                    {activity.map(({ month, count }) => (
                      <div key={month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          {count}
                        </span>
                        <div
                          className="w-full max-w-9 rounded-t-md bg-brand-500 dark:bg-brand-400"
                          style={{ height: `${Math.round((count / maxMonth) * 100)}%` }}
                          role="img"
                          aria-label={`${formatMonth(month)}: ${count} ${count === 1 ? 'memory' : 'memories'}`}
                          title={`${formatMonth(month)}: ${count}`}
                        />
                        <span className="max-w-full truncate text-[10px] text-slate-500 dark:text-slate-400">
                          {formatMonth(month).split(' ')[0]}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-white/10">
                <p className="text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  Top categories
                </p>
                {categories.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                    {stats?.uncategorized > 0
                      ? `${stats.uncategorized} ${stats.uncategorized === 1 ? 'memory is' : 'memories are'} uncategorized.`
                      : 'No categorized memories yet.'}
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {categories.map((category) => (
                      <li key={category.id}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                            {category.name}
                          </span>
                          <span className="ml-2 shrink-0 text-slate-500 dark:text-slate-400">
                            {category.count}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-white/10">
                          <div
                            className="h-full rounded-full bg-brand-500 dark:bg-brand-400"
                            style={{
                              width: `${Math.round((category.count / maxCategory) * 100)}%`,
                              ...(category.color ? { backgroundColor: category.color } : {}),
                            }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
