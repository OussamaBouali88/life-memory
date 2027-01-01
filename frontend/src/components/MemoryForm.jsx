import { CalendarDays, Hash, ImagePlus, MapPin, Star, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiErrorMessage } from '../lib/api.js';
import {
  addMediaFiles,
  formatMediaSize,
  MEDIA_ACCEPT,
  MAX_MEDIA_BYTES,
} from '../lib/media.js';
import {
  hasMedia,
  MAX_TAGS_PER_MEMORY,
  normalizeDateInput,
  validateMemoryForm,
} from '../lib/memories.js';
import { Alert } from './ui/Alert.jsx';
import { Button } from './ui/Button.jsx';
import { Card } from './ui/Card.jsx';
import { Input } from './ui/Input.jsx';

const labelClass = 'mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200';
const selectClass =
  'h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200 dark:border-white/15 dark:bg-surface-50 dark:text-slate-100 dark:focus:border-brand-400 dark:focus:ring-brand-500/30';
const textareaClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200 dark:border-white/15 dark:bg-surface-50 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-brand-400 dark:focus:ring-brand-500/30';

/** Initial form values from a stored memory (or defaults for a new one). */
export function initialMemoryValues(memory = null) {
  return {
    title: memory?.title ?? '',
    description: memory?.description ?? '',
    date: memory?.date ? String(memory.date).slice(0, 10) : '',
    location: memory?.location ?? '',
    categoryId: memory?.categoryId ?? '',
    tagIds: Array.isArray(memory?.tagIds) ? [...memory.tagIds] : [],
    isFavorite: Boolean(memory?.isFavorite),
  };
}

/**
 * Shared create/edit form for memories (LM-242, LM-243, LM-246).
 * Validation uses @life-memory/shared's createMemorySchema so client and API agree.
 * `onSubmit(payload, files)` receives the validated fields and any selected media
 * files to upload after the memory is saved.
 */
export function MemoryForm({
  memory = null,
  categories = [],
  tags = [],
  onSubmit,
  onCancel,
  submitLabel = 'Save memory',
  allowMedia = true,
}) {
  const [values, setValues] = useState(() => initialMemoryValues(memory));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState([]);
  const [fileErrors, setFileErrors] = useState([]);

  function setField(name, value) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
    setFormError('');
  }

  function toggleTag(tagId) {
    setValues((current) => {
      const selected = current.tagIds.includes(tagId)
        ? current.tagIds.filter((id) => id !== tagId)
        : current.tagIds.length < MAX_TAGS_PER_MEMORY
          ? [...current.tagIds, tagId]
          : current.tagIds;
      return { ...current, tagIds: selected };
    });
  }

  function handleFiles(event) {
    const { files: nextFiles, errors: nextErrors } = addMediaFiles(files, event.target.files);
    setFiles(nextFiles);
    setFileErrors(nextErrors);
    event.target.value = '';
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    const validation = validateMemoryForm(values);
    if (validation.status === 'invalid') {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await onSubmit(validation.value, files);
    } catch (error) {
      const issues = error?.response?.data?.issues;
      if (Array.isArray(issues) && issues.length) {
        const nextErrors = {};
        for (const issue of issues) {
          const field = issue.path?.length ? issue.path.join('.') : 'form';
          if (!nextErrors[field]) nextErrors[field] = issue.message;
        }
        setErrors(nextErrors);
      }
      setFormError(apiErrorMessage(error, 'Could not save this memory.'));
    } finally {
      setSaving(false);
    }
  }

  const atTagLimit = values.tagIds.length >= MAX_TAGS_PER_MEMORY;
  const attachedMedia = memory?.media ?? [];
  const dateValue = normalizeDateInput(values.date) ?? '';

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {formError ? <Alert tone="error">{formError}</Alert> : null}

      <Card className="space-y-5 p-5 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            The moment
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Give your memory a title and the details you want to remember.
          </p>
        </div>

        <Input
          label="Title *"
          placeholder="e.g. Sunrise at the coast"
          value={values.title}
          onChange={(event) => setField('title', event.target.value)}
          error={errors.title}
          maxLength={150}
          required
        />

        <div>
          <label htmlFor="memory-description" className={labelClass}>
            Description
          </label>
          <textarea
            id="memory-description"
            rows={5}
            placeholder="What happened? How did it feel? Who was there?"
            value={values.description}
            onChange={(event) => setField('description', event.target.value)}
            aria-invalid={errors.description ? 'true' : undefined}
            className={`${textareaClass} ${errors.description ? 'border-rose-400 focus:ring-rose-200' : ''}`}
            maxLength={5000}
          />
          {errors.description ? (
            <p className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">
              {errors.description}
            </p>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Input
            label="Date"
            type="date"
            icon={CalendarDays}
            value={dateValue}
            onChange={(event) => setField('date', event.target.value)}
            error={errors.date}
            hint="Optional — leave empty if the exact date does not matter."
          />
          <Input
            label="Location"
            icon={MapPin}
            placeholder="e.g. Essaouira"
            value={values.location}
            onChange={(event) => setField('location', event.target.value)}
            error={errors.location}
            maxLength={150}
          />
        </div>
      </Card>

      <Card className="space-y-5 p-5 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Organization
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Pick one category and any combination of tags (up to {MAX_TAGS_PER_MEMORY}).
          </p>
        </div>

        <div>
          <label htmlFor="memory-category" className={labelClass}>
            Category
          </label>
          <select
            id="memory-category"
            value={values.categoryId}
            onChange={(event) => setField('categoryId', event.target.value)}
            className={selectClass}
          >
            <option value="">No category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          {errors.categoryId ? (
            <p className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">
              {errors.categoryId}
            </p>
          ) : null}
        </div>

        <div>
          <span className={labelClass}>Tags</span>
          {tags.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No tags yet — create them on the{' '}
              <Link to="/tags" className="font-semibold text-brand-600 hover:underline dark:text-brand-300">
                Tags page
              </Link>
              .
            </p>
          ) : (
            <>
              <div role="group" aria-label="Memory tags" className="flex flex-wrap gap-2">
                {tags.map((tag) => {
                  const checked = values.tagIds.includes(tag.id);
                  return (
                    <label
                      key={tag.id}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-colors ${
                        checked
                          ? 'cursor-pointer bg-brand-50 text-brand-700 ring-brand-300 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/40'
                          : atTagLimit
                            ? 'cursor-not-allowed opacity-50 bg-surface-50 text-slate-600 ring-slate-200 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10'
                            : 'cursor-pointer bg-surface-50 text-slate-600 ring-slate-200 hover:bg-surface-100 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && atTagLimit}
                        onChange={() => toggleTag(tag.id)}
                        className="sr-only"
                      />
                      <Hash className="size-3" aria-hidden="true" />
                      {tag.name}
                    </label>
                  );
                })}
              </div>
              {atTagLimit ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Maximum {MAX_TAGS_PER_MEMORY} tags per memory reached.
                </p>
              ) : null}
            </>
          )}
          {errors.tagIds ? (
            <p className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">{errors.tagIds}</p>
          ) : null}
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={values.isFavorite}
            onChange={(event) => setField('isFavorite', event.target.checked)}
            className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          <Star className="size-4 text-amber-500" aria-hidden="true" />
          Mark as favorite
        </label>
        {errors.isFavorite ? (
          <p className="mt-1.5 text-sm text-rose-600 dark:text-rose-400">{errors.isFavorite}</p>
        ) : null}
      </Card>

      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <ImagePlus className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Photos, videos &amp; audio
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {allowMedia
                ? `Attach images, videos or audio (up to ${formatMediaSize(MAX_MEDIA_BYTES)} each). Files are saved privately when you submit.`
                : `${attachedMedia.length} attachment${attachedMedia.length === 1 ? '' : 's'} saved on this memory. Add or remove files in the media section of the details page.`}
            </p>
          </div>
        </div>

        {allowMedia ? (
          <>
            <input
              id="memory-media"
              type="file"
              accept={MEDIA_ACCEPT}
              multiple
              onChange={handleFiles}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-brand-50 file:px-3.5 file:py-2 file:text-sm file:font-semibold file:text-brand-700 hover:file:bg-brand-100 dark:text-slate-300 dark:file:bg-brand-500/15 dark:file:text-brand-200"
            />
            {fileErrors.length ? (
              <Alert tone="error">
                <ul className="list-disc space-y-1 pl-4">
                  {fileErrors.map((message, index) => (
                    <li key={`${message}-${index}`}>{message}</li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            {files.length ? (
              <ul className="space-y-2">
                {files.map((file, index) => (
                  <li
                    key={`${file.name}:${file.size}:${file.lastModified}:${index}`}
                    className="flex items-center justify-between gap-3 rounded-xl bg-surface-50 px-3 py-2 text-sm dark:bg-white/5"
                  >
                    <span className="min-w-0 truncate text-slate-700 dark:text-slate-200">
                      {file.name}{' '}
                      <span className="text-xs text-slate-400">
                        ({formatMediaSize(file.size)})
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      onClick={() =>
                        setFiles((current) =>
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
                      className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {hasMedia(memory) ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {attachedMedia.length} existing attachment
                {attachedMedia.length === 1 ? '' : 's'} will be kept.
              </p>
            ) : null}
          </>
        ) : null}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={saving}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="secondary" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
