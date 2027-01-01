import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MemoryForm } from '../components/MemoryForm.jsx';
import { Alert } from '../components/ui/Alert.jsx';
import { api, apiErrorMessage } from '../lib/api.js';
import { uploadMediaFile } from '../lib/media.js';
import { fetchAllPages } from '../lib/memories.js';

const byName = (a, b) => a.name.localeCompare(b.name);

/** Create Memory page (LM-242): save a new experience and its private media. */
export function CreateMemoryPage() {
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const get = (path, config) => api.get(path, config);
      const [nextCategories, nextTags] = await Promise.all([
        fetchAllPages(get, '/api/categories', 'categories'),
        fetchAllPages(get, '/api/tags', 'tags'),
      ]);
      setCategories(nextCategories.sort(byName));
      setTags(nextTags.sort(byName));
    } catch (error) {
      setLoadError(apiErrorMessage(error, 'Could not load categories and tags.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit(payload, files = []) {
    const { data } = await api.post('/api/memories', payload);
    const memory = data.memory;
    const mediaErrors = [];

    for (const file of files) {
      try {
        await uploadMediaFile(api, memory.id, file);
      } catch (error) {
        mediaErrors.push(`“${file.name}”: ${apiErrorMessage(error, 'Upload failed.')}`);
      }
    }

    navigate(`/memories/${memory.id}`, {
      state: {
        flash: { tone: 'success', message: `Memory “${memory.title}” saved.` },
        mediaErrors,
      },
    });
  }

  return (
    <div className="space-y-6">
      <header>
        <Link
          to="/memories"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-300"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to My Memories
        </Link>
        <h1 className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
          Create a memory
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Capture a personal experience, organize it and attach the moments that matter.
        </p>
      </header>

      {loadError ? <Alert tone="error">{loadError}</Alert> : null}

      {loading ? (
        <div className="rounded-card bg-surface-0 p-8 text-center text-sm text-slate-500 shadow-card ring-1 ring-slate-200/70 dark:text-slate-400 dark:ring-white/10">
          Loading form options…
        </div>
      ) : (
        <MemoryForm
          categories={categories}
          tags={tags}
          onSubmit={handleSubmit}
          onCancel={() => navigate('/memories')}
          submitLabel="Create memory"
        />
      )}
    </div>
  );
}
