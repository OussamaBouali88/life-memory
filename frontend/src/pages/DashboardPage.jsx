import {
  CalendarDays,
  Heart,
  MailWarning,
  MapPin,
  NotebookPen,
  Plus,
  UserRound,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FavoriteButton } from '../components/FavoriteButton.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { fetchAllPages } from '../lib/memories.js';

const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });
const memoryDateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardPage() {
  const { user, resendVerification, refreshUser } = useAuth();
  const [memories, setMemories] = useState(null);
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState(null);

  useEffect(() => {
    let active = true;

    const get = (path, config) => api.get(path, config);
    fetchAllPages(get, '/api/memories', 'memories')
      .then((items) => {
        if (active) setMemories(items);
      })
      .catch(() => {
        if (active) setMemories([]);
      });

    return () => {
      active = false;
    };
  }, []);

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

  const memoryCount = memories?.length ?? 0;
  const recent = memories?.slice(0, 5) ?? [];

  const stats = [
    {
      label: 'Memories saved',
      value: memories === null ? '—' : memoryCount,
      Icon: NotebookPen,
    },
    {
      label: 'Member since',
      value: user?.createdAt ? dateFormatter.format(new Date(user.createdAt)) : '—',
      Icon: CalendarDays,
    },
    {
      label: 'Signed in as',
      value: user?.email ?? '—',
      Icon: UserRound,
    },
  ];

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">
          {greeting()}, {user?.displayName}
        </p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">Your memory space</h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          A calm place to keep the moments that matter — with more capture tools arriving soon.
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
            Your account is ready. Profile management, secure sessions and the memory API are live —
            so the next chapter can start right away.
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
              to="/settings"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/20 transition-colors hover:bg-white/20"
            >
              <UserRound className="size-4" aria-hidden="true" />
              Manage your profile
            </Link>
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map(({ label, value, Icon }) => (
          <Card key={label} className="flex items-center gap-4 p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
                {label}
              </span>
              <span className="mt-0.5 block truncate text-sm font-semibold text-slate-900 dark:text-white">
                {value}
              </span>
            </span>
          </Card>
        ))}
      </div>

      <Card className="p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Recent memories</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              The latest moments you have saved.
            </p>
          </div>
          <Link
            to="/memories"
            className="rounded-full bg-surface-100 px-3 py-1 text-xs font-semibold text-slate-600 hover:text-brand-600 dark:bg-white/10 dark:text-slate-300 dark:hover:text-brand-300"
          >
            View all
          </Link>
        </div>

        {memories === null ? (
          <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">Loading memories…</p>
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
                  <Heart className="size-4" aria-hidden="true" />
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
                <FavoriteButton
                  memory={memory}
                  onChange={(updated) =>
                    setMemories((current) =>
                      current.map((item) => (item.id === updated.id ? updated : item)),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
