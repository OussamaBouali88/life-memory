import {
  ArrowLeft,
  CalendarDays,
  Hash,
  ImagePlus,
  MapPin,
  Pencil,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FavoriteButton } from '../components/FavoriteButton.jsx';
import { MediaGallery } from '../components/MediaGallery.jsx';
import { MemoryForm } from '../components/MemoryForm.jsx';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import {
  addMediaFiles,
  formatMediaSize,
  MEDIA_ACCEPT,
  uploadMediaFile,
} from '../lib/media.js';
import { fetchAllPages, toMemoryPatch } from '../lib/memories.js';

const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const byName = (a, b) => a.name.localeCompare(b.name);

/** Memory Details page (LM-243): full information, attached media and actions. */
export function MemoryDetailsPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [memory, setMemory] = useState(null);
  const [media, setMedia] = useState([]);
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState(location.state?.flash ?? null);
  const [mediaErrors, setMediaErrors] = useState(location.state?.mediaErrors ?? []);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [deletingMediaId, setDeletingMediaId] = useState(null);
  const [confirmDeleteMemory, setConfirmDeleteMemory] = useState(false);
  const [deletingMemory, setDeletingMemory] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const editing = searchParams.get('edit') === '1';

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const get = (path, config) => api.get(path, config);
      const [memoryResponse, mediaResponse, nextCategories, nextTags] = await Promise.all([
        api.get(`/api/memories/${id}`),
        api.get(`/api/memories/${id}/media`),
        fetchAllPages(get, '/api/categories', 'categories'),
        fetchAllPages(get, '/api/tags', 'tags'),
      ]);
      setMemory(memoryResponse.data.memory);
      setMedia(mediaResponse.data.media ?? []);
      setCategories(nextCategories.sort(byName));
      setTags(nextTags.sort(byName));
    } catch (error) {
      setLoadError(apiErrorMessage(error, 'Could not load this memory.'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load, retryKey]);

  const category = memory?.categoryId
    ? categories.find((item) => item.id === memory.categoryId)
    : null;
  const memoryTags = (memory?.tagIds ?? [])
    .map((tagId) => tags.find((tag) => tag.id === tagId))
    .filter(Boolean);

  function startEditing() {
    setFeedback(null);
    setSearchParams({ edit: '1' });
  }

  function stopEditing() {
    setSearchParams({});
  }

  async function handleSave(payload) {
    const { data } = await api.patch(`/api/memories/${id}`, toMemoryPatch(payload));
    setMemory(data.memory);
    stopEditing();
    setFeedback({ tone: 'success', message: 'Memory updated.' });
  }

  function handleFileSelection(event) {
    const { files, errors } = addMediaFiles(pendingFiles, event.target.files);
    setPendingFiles(files);
    setMediaErrors(errors);
    event.target.value = '';
  }

  async function handleUpload(event) {
    event.preventDefault();
    if (!pendingFiles.length) return;
    setUploading(true);
    setMediaErrors([]);
    const errors = [];
    const uploaded = [];
    const failed = [];

    for (const file of pendingFiles) {
      try {
        uploaded.push(await uploadMediaFile(api, id, file));
      } catch (error) {
        failed.push(file);
        errors.push(`“${file.name}”: ${apiErrorMessage(error, 'Upload failed.')}`);
      }
    }

    if (uploaded.length) {
      setMedia((current) => [...current, ...uploaded]);
      setFeedback({
        tone: 'success',
        message: `${uploaded.length} file${uploaded.length === 1 ? '' : 's'} attached.`,
      });
    }
    setPendingFiles(failed);
    if (errors.length) setMediaErrors(errors);
    setUploading(false);
  }

  async function handleDeleteMedia(item) {
    setFeedback(null);
    setMediaErrors([]);
    setDeletingMediaId(item.id);
    try {
      await api.delete(`/api/memories/${id}/media/${item.id}`);
      setMedia((current) => current.filter((file) => file.id !== item.id));
      setFeedback({ tone: 'success', message: `Attachment “${item.fileName}” removed.` });
    } catch (error) {
      setMediaErrors([apiErrorMessage(error, 'Could not remove this attachment.')]);
    } finally {
      setDeletingMediaId(null);
    }
  }

  async function handleDeleteMemory() {
    setFeedback(null);
    if (!confirmDeleteMemory) {
      setConfirmDeleteMemory(true);
      return;
    }
    setDeletingMemory(true);
    try {
      await api.delete(`/api/memories/${id}`);
      navigate('/memories', {
        state: { flash: { tone: 'success', message: `Memory “${memory.title}” deleted.` } },
      });
    } catch (error) {
      setFeedback({ tone: 'error', message: apiErrorMessage(error, 'Could not delete this memory.') });
      setDeletingMemory(false);
      setConfirmDeleteMemory(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/memories"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-300"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to My Memories
          </Link>
          <h1 className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
            {memory ? memory.title : 'Memory details'}
          </h1>
        </div>
        {memory && !editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <FavoriteButton
              memory={memory}
              showLabel
              onChange={(updated) => {
                setMemory(updated);
                setFeedback({
                  tone: 'success',
                  message: updated.isFavorite ? 'Added to favorites.' : 'Removed from favorites.',
                });
              }}
            />
            <Button type="button" variant="secondary" size="sm" onClick={startEditing}>
              <Pencil className="size-4" aria-hidden="true" />
              Edit
            </Button>
            <Button
              type="button"
              variant={confirmDeleteMemory ? 'danger' : 'secondary'}
              size="sm"
              loading={deletingMemory}
              onClick={handleDeleteMemory}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              {confirmDeleteMemory ? 'Confirm delete' : 'Delete'}
            </Button>
            {confirmDeleteMemory ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDeleteMemory(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>

      {feedback ? (
        <Alert tone={feedback.tone}>
          <span className="flex flex-wrap items-center justify-between gap-3">
            {feedback.message}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline"
            >
              Dismiss
            </button>
          </span>
        </Alert>
      ) : null}

      {mediaErrors.length ? (
        <Alert tone="error">
          <ul className="list-disc space-y-1 pl-4">
            {mediaErrors.map((message, index) => (
              <li key={`${message}-${index}`}>{message}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {loading ? (
        <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading this memory…
        </Card>
      ) : loadError ? (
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
      ) : editing ? (
        <MemoryForm
          memory={{ ...memory, media }}
          categories={categories}
          tags={tags}
          allowMedia={false}
          onSubmit={handleSave}
          onCancel={stopEditing}
          submitLabel="Save changes"
        />
      ) : (
        <div className="space-y-6">
          <Card className="space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              {memory.date ? (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-4" aria-hidden="true" />
                  {dateFormatter.format(new Date(memory.date))}
                </span>
              ) : null}
              {memory.location ? (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4" aria-hidden="true" />
                  {memory.location}
                </span>
              ) : null}
              {memory.isFavorite ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30">
                  <Star className="size-3 fill-amber-400 text-amber-400" aria-hidden="true" />
                  Favorite
                </span>
              ) : null}
            </div>

            {category ? (
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Category
                </span>
                <p className="mt-1 inline-flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
                  <span
                    className="size-3 rounded-full"
                    style={{ backgroundColor: category.color || '#3b82f6' }}
                    aria-hidden="true"
                  />
                  {category.name}
                </p>
              </div>
            ) : null}

            {memory.description ? (
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Story
                </span>
                <p className="mt-2 text-sm leading-relaxed text-slate-700 whitespace-pre-line dark:text-slate-200">
                  {memory.description}
                </p>
              </div>
            ) : (
              <p className="text-sm italic text-slate-400">No description added yet.</p>
            )}

            {memoryTags.length ? (
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Tags
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {memoryTags.map((tag) => (
                    <span
                      key={tag.id}
                      className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"
                    >
                      <Hash className="size-3" aria-hidden="true" />
                      {tag.name}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>

          <section className="space-y-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                Attached media
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Photos, videos and audio stored privately with this memory.
              </p>
            </div>

            <MediaGallery media={media} onDelete={handleDeleteMedia} deleteId={deletingMediaId} />

            <Card className="space-y-3 p-5">
              <label htmlFor="details-media" className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                <ImagePlus className="size-4 text-brand-600 dark:text-brand-300" aria-hidden="true" />
                Add files
              </label>
              <form onSubmit={handleUpload} className="space-y-3">
                <input
                  id="details-media"
                  type="file"
                  accept={MEDIA_ACCEPT}
                  multiple
                  onChange={handleFileSelection}
                  className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-brand-50 file:px-3.5 file:py-2 file:text-sm file:font-semibold file:text-brand-700 hover:file:bg-brand-100 dark:text-slate-300 dark:file:bg-brand-500/15 dark:file:text-brand-200"
                />
                {pendingFiles.length ? (
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {pendingFiles.map((file) => (
                      <li
                        key={`${file.name}:${file.size}:${file.lastModified}`}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="min-w-0 truncate">
                          {file.name} ({formatMediaSize(file.size)})
                        </span>
                        <button
                          type="button"
                          disabled={uploading}
                          aria-label={`Remove ${file.name}`}
                          onClick={() =>
                            setPendingFiles((current) =>
                              current.filter(
                                (item) =>
                                  !(
                                    item.name === file.name &&
                                    item.size === file.size &&
                                    item.lastModified === file.lastModified
                                  ),
                              ),
                            )
                          }
                          className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <Button type="submit" size="sm" loading={uploading} disabled={!pendingFiles.length}>
                  Upload selected files
                </Button>
              </form>
            </Card>
          </section>
        </div>
      )}
    </div>
  );
}
