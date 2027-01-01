/**
 * Client-side helpers for private memory media (LM-242, LM-243, LM-245, LM-276).
 *
 * The backend allow-list is defined in backend/src/lib/file-validation.js; only
 * these MIME types (with a matching extension and verified magic bytes) are
 * accepted. Files are uploaded one at a time in the `file` multipart field and
 * downloaded through the authenticated, owner-scoped /file route as a Blob.
 */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

export const ALLOWED_MEDIA_TYPES = Object.freeze({
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
  'video/mp4': ['.mp4'],
  'video/quicktime': ['.mov'],
  'video/webm': ['.webm'],
  'audio/mpeg': ['.mp3'],
  'audio/wav': ['.wav'],
  'audio/ogg': ['.ogg'],
  'audio/mp4': ['.m4a'],
});

export const MEDIA_ACCEPT = Object.keys(ALLOWED_MEDIA_TYPES).join(',');

export function extensionOf(fileName = '') {
  const dot = String(fileName).lastIndexOf('.');
  return dot > 0 ? String(fileName).slice(dot).toLowerCase() : '';
}

/** Return { status: 'valid' } or { status: 'invalid', error } for one File. */
export function validateMediaFile(file) {
  if (!file) return { status: 'invalid', error: 'Choose a file to upload.' };
  const mimeType = String(file.type ?? '').split(';', 1)[0].trim().toLowerCase();
  const extensions = ALLOWED_MEDIA_TYPES[mimeType];
  if (!extensions) {
    return { status: 'invalid', error: `“${file.name}” has an unsupported file type.` };
  }
  if (!extensions.includes(extensionOf(file.name))) {
    return { status: 'invalid', error: `“${file.name}” extension does not match its type.` };
  }
  if (file.size === 0) {
    return { status: 'invalid', error: `“${file.name}” is empty.` };
  }
  if (file.size > MAX_MEDIA_BYTES) {
    return { status: 'invalid', error: `“${file.name}” exceeds the 50 MB limit.` };
  }
  return { status: 'valid' };
}

/** Add newly chosen files, skipping exact duplicates and returning any errors. */
export function addMediaFiles(current = [], selected = []) {
  const files = [...current];
  const errors = [];
  const key = (file) => `${file.name}:${file.size}:${file.lastModified}`;
  const seen = new Set(files.map(key));

  for (const file of Array.from(selected)) {
    const checked = validateMediaFile(file);
    if (checked.status === 'invalid') {
      errors.push(checked.error);
      continue;
    }
    const id = key(file);
    if (seen.has(id)) continue;
    seen.add(id);
    files.push(file);
  }
  return { files, errors };
}

/** POST one file to /api/memories/:id/media. Caller owns the error display. */
export async function uploadMediaFile(api, memoryId, file) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.post(`/api/memories/${memoryId}/media`, form, {
    headers: { 'Content-Type': undefined },
    // Media can be up to 50 MB; the shared 10s client timeout would abort it mid-transfer.
    timeout: 0,
  });
  return data.media;
}

/** Fetch a private media file as an object URL using the authenticated client. */
export async function fetchMediaUrl(api, path) {
  const { data } = await api.get(path, { responseType: 'blob', timeout: 0 });
  return URL.createObjectURL(data);
}

export function revokeMediaUrl(url) {
  if (url) URL.revokeObjectURL(url);
}

const SEARCH_PAGE_LIMIT = 50; // searchQuerySchema caps limit at 50.
const MEDIA_GROUPS = ['image', 'video', 'audio'];

/**
 * The memories list endpoint does not embed attachment metadata. Find which
 * memories have media using the owner-scoped, mediaType-filtered search API
 * (one batched read per MIME group instead of one request per memory).
 */
export async function fetchMediaMemoryIds(api) {
  const ids = new Set();
  for (const mediaType of MEDIA_GROUPS) {
    const first = await api.get('/api/search', {
      params: { mediaType, page: 1, limit: SEARCH_PAGE_LIMIT, sort: 'newest' },
    });
    const total = Number(first.data?.total ?? 0);
    for (const hit of first.data?.results ?? []) ids.add(hit.id);
    const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_LIMIT));
    for (let page = 2; page <= pages; page += 1) {
      const response = await api.get('/api/search', {
        params: { mediaType, page, limit: SEARCH_PAGE_LIMIT, sort: 'newest' },
      });
      for (const hit of response.data?.results ?? []) ids.add(hit.id);
    }
  }
  return ids;
}

export function mediaKind(media) {
  const mime = String(media?.mimeType ?? '');
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function formatMediaSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
