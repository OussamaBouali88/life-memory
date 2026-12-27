import { BarChart3, Heart, Image, NotebookPen } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { api, apiErrorMessage } from '../lib/api.js';

const monthLabel = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' });

function formatMonth(month) {
  const date = new Date(`${month}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? month : monthLabel.format(date);
}

/**
 * Statistics page (LM-270). Reads account-scoped aggregates from
 * GET /api/statistics (LM-271). No fabricated numbers: an empty account gets an
 * honest empty state instead of placeholder bars.
 */
export function StatisticsPage() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/api/statistics');
      setStats(data);
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not load your statistics.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const totalMemories = stats?.totalMemories ?? 0;
  const activity = stats?.monthlyActivity ?? [];
  const categories = stats?.topCategories ?? [];
  const maxMonth = Math.max(1, ...activity.map((item) => item.count));
  const maxCategory = Math.max(1, ...categories.map((item) => item.count));

  const summary = [
    { label: 'Memories saved', value: totalMemories, Icon: NotebookPen },
    { label: 'Favorites', value: stats?.favorites ?? 0, Icon: Heart },
    { label: 'Media files', value: stats?.totalMedia ?? 0, Icon: Image },
    { label: 'Active months', value: activity.length, Icon: BarChart3 },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">Statistics</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
          The shape of your story
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          A private, data-driven view of the memories you have kept.
        </p>
      </header>

      {error ? (
        <Alert tone="error">
          <span className="flex flex-wrap items-center gap-3">
            {error}
            <Button type="button" variant="secondary" size="sm" onClick={load}>
              Try again
            </Button>
          </span>
        </Alert>
      ) : null}

      {loading ? (
        <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Calculating your statistics…
        </Card>
      ) : !stats || totalMemories === 0 ? (
        <Card className="p-8 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <BarChart3 className="size-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            Nothing to chart yet
          </h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Once you save memories, your monthly activity, categories and favorites will appear
            here. This page only ever shows your own data.
          </p>
          <Link
            to="/dashboard"
            className="mt-5 inline-flex text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-300"
          >
            Back to your dashboard
          </Link>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {summary.map(({ label, value, Icon }) => (
              <Card key={label} className="flex items-center gap-4 p-5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
                    {label}
                  </span>
                  <span className="mt-0.5 block text-2xl font-bold text-slate-900 dark:text-white">
                    {value}
                  </span>
                </span>
              </Card>
            ))}
          </div>

          <Card className="p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Monthly activity
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Memories grouped by the month they belong to.
            </p>

            <div className="mt-6 flex h-44 items-end gap-2 overflow-x-auto pb-1 sm:gap-3">
              {activity.map(({ month, count }) => (
                <div key={month} className="flex h-full min-w-10 flex-1 flex-col items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {count}
                  </span>
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className="w-full max-w-12 rounded-t-lg bg-brand-500 transition-all dark:bg-brand-400"
                      style={{ height: `${Math.round((count / maxMonth) * 100)}%` }}
                      role="img"
                      aria-label={`${formatMonth(month)}: ${count} ${count === 1 ? 'memory' : 'memories'}`}
                      title={`${formatMonth(month)}: ${count}`}
                    />
                  </div>
                  <span className="text-[11px] whitespace-nowrap text-slate-500 dark:text-slate-400">
                    {formatMonth(month)}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Top categories
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Where your memories are collected most.
              </p>

              {categories.length === 0 ? (
                <p className="mt-5 text-sm text-slate-500 dark:text-slate-400">
                  No categorized memories yet.
                  {stats.uncategorized > 0
                    ? ` ${stats.uncategorized} ${stats.uncategorized === 1 ? 'memory is' : 'memories are'} uncategorized.`
                    : ''}
                </p>
              ) : (
                <ul className="mt-5 space-y-3.5">
                  {categories.map((category) => (
                    <li key={category.id}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {category.name}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">{category.count}</span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-white/10">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.round((category.count / maxCategory) * 100)}%`,
                            backgroundColor: category.color ?? undefined,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Collection at a glance
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Calculated from your own records, never from anyone else’s.
              </p>

              <dl className="mt-5 divide-y divide-slate-200 dark:divide-white/10 text-sm">
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500 dark:text-slate-400">Favorites</dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {stats.favorites}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500 dark:text-slate-400">Uncategorized</dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {stats.uncategorized}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500 dark:text-slate-400">Media files</dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {stats.totalMedia}
                  </dd>
                </div>
              </dl>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
