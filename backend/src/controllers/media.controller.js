import * as mediaService from '../services/media.service.js';

export async function listMedia(req, res) {
  const media = await mediaService.listMedia(req.user, req.params.memoryId);
  res.json({ media });
}

export async function uploadMedia(req, res) {
  const media = await mediaService.uploadMedia(req.user, req.params.memoryId, req.file);
  res.status(201).json({ media });
}

/**
 * Content-Disposition for an inline preview with an ASCII fallback and the
 * RFC 5987 UTF-8 name. The name is already sanitized by the upload validator.
 */
function contentDisposition(fileName) {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  // RFC 5987 attr-char excludes ' ( ) *, which encodeURIComponent leaves as-is.
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export async function downloadMedia(req, res, next) {
  const { media, absolutePath } = await mediaService.getMediaFile(
    req.user,
    req.params.memoryId,
    req.params.mediaId,
  );

  // Private media: only the type verified at upload time is served, never
  // sniffed, cached or indexed. res.sendFile streams the bytes and supports
  // Range requests for audio/video playback.
  res.setHeader('Content-Type', media.mimeType);
  res.setHeader('Content-Disposition', contentDisposition(media.fileName));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // A callback lets a file removed after locateMediaFile() return the same 404
  // instead of an aborted/500 response.
  res.sendFile(absolutePath, (error) => {
    if (!error) return;
    if (res.headersSent) {
      res.destroy(error);
      return;
    }
    // Errors before streaming (e.g. 416) use the JSON error contract, not the
    // file headers prepared above.
    res.removeHeader('Content-Type');
    res.removeHeader('Content-Disposition');
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      res.status(404).json({ error: 'Media not found' });
      return;
    }
    next(error);
  });
}

export async function deleteMedia(req, res) {
  await mediaService.deleteMedia(req.user, req.params.memoryId, req.params.mediaId);
  res.status(204).end();
}
