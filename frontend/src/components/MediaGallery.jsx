import { File, Music, Trash2, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, apiErrorMessage } from '../lib/api.js';
import { fetchMediaUrl, formatMediaSize, mediaKind, revokeMediaUrl } from '../lib/media.js';

/** One private media file, fetched with the authenticated client (LM-276). */
function MediaItem({ media, onDelete, deleting }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const kind = mediaKind(media);

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    fetchMediaUrl(api, media.url)
      .then((nextUrl) => {
        objectUrl = nextUrl;
        if (active) setUrl(nextUrl);
        else revokeMediaUrl(nextUrl);
      })
      .catch((requestError) => {
        if (active) setError(apiErrorMessage(requestError, 'Could not load this file.'));
      });

    return () => {
      active = false;
      revokeMediaUrl(objectUrl);
    };
  }, [media.url]);

  return (
    <li className="overflow-hidden rounded-xl bg-surface-50 ring-1 ring-slate-200/70 dark:bg-white/5 dark:ring-white/10">
      <div className="flex min-h-28 items-center justify-center bg-slate-100 dark:bg-slate-900/60">
        {error ? (
          <p role="alert" className="px-3 text-center text-xs text-rose-600 dark:text-rose-400">
            {error}
          </p>
        ) : !url ? (
          <span className="text-xs text-slate-400">Loading…</span>
        ) : kind === 'image' ? (
          <img
            src={url}
            alt={media.fileName}
            className="max-h-72 w-full object-contain"
          />
        ) : kind === 'video' ? (
          <video src={url} controls preload="metadata" className="max-h-72 w-full" />
        ) : kind === 'audio' ? (
          <audio src={url} controls preload="metadata" className="w-full px-3 py-4" />
        ) : (
          <a
            href={url}
            download={media.fileName}
            className="inline-flex items-center gap-2 px-3 py-6 text-sm font-medium text-brand-600 hover:underline dark:text-brand-300"
          >
            <File className="size-5" aria-hidden="true" />
            Download {media.fileName}
          </a>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">
            {kind === 'audio' ? <Music className="mr-1 inline size-3.5" aria-hidden="true" /> : null}
            {kind === 'video' ? <Video className="mr-1 inline size-3.5" aria-hidden="true" /> : null}
            {media.fileName}
          </p>
          <p className="text-[11px] text-slate-400">{formatMediaSize(media.sizeBytes)}</p>
        </div>
        <button
          type="button"
          disabled={deleting}
          onClick={() => onDelete(media)}
          aria-label={`Delete ${media.fileName}`}
          className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

/** Gallery of a memory's private attachments with per-item delete. */
export function MediaGallery({ media = [], onDelete, deleteId = null }) {
  if (!media.length) return null;

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {media.map((item) => (
        <MediaItem
          key={item.id}
          media={item}
          onDelete={onDelete}
          deleting={deleteId === item.id}
        />
      ))}
    </ul>
  );
}
