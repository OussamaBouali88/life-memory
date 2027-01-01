import { Star } from 'lucide-react';
import { useState } from 'react';
import { api, apiErrorMessage } from '../lib/api.js';
import { applyFavoriteResponse, favoriteRequest } from '../lib/favorites.js';

/**
 * Mark or unmark a memory as a favorite (LM-246). Works on any screen that
 * renders a memory; `onChange` receives the updated memory from the API.
 */
export function FavoriteButton({ memory, onChange, showLabel = false, className = '' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = Boolean(memory.isFavorite);

  async function handleToggle(event) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;

    setBusy(true);
    setError('');
    try {
      const { method, url } = favoriteRequest(memory.id, active);
      const { data } = await api({ method, url });
      onChange?.(applyFavoriteResponse(memory, data.memory));
    } catch (requestError) {
      setError(apiErrorMessage(requestError, 'Could not update favorite.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={handleToggle}
        disabled={busy}
        aria-pressed={active}
        aria-label={
          active
            ? `Remove “${memory.title}” from favorites`
            : `Add “${memory.title}” to favorites`
        }
        title={active ? 'Remove from favorites' : 'Mark as favorite'}
        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none disabled:opacity-60 ${
          active
            ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30'
            : 'text-slate-500 hover:bg-surface-100 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-amber-300'
        }`}
      >
        <Star
          className={`size-4 ${active ? 'fill-amber-400 text-amber-400' : ''}`}
          aria-hidden="true"
        />
        {showLabel && <span>{active ? 'Favorited' : 'Add to favorites'}</span>}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          {error}
        </span>
      ) : null}
    </span>
  );
}
