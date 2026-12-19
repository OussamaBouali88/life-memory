import { HttpError } from '../lib/http-error.js';

/**
 * Placeholder so the media routes exist before LM-245 adds Multer storage.
 * Throw 501 instead of pretending an upload worked.
 */
const notImplemented = (feature) => new HttpError(501, `${feature} is not implemented yet`);

export async function listMedia() {
  throw notImplemented('Listing memory media (LM-245)');
}

export async function uploadMedia() {
  // LM-245 must parse the multipart file with size limits and run its bytes
  // through validateMediaUpload() from lib/file-validation.js (LM-282) before
  // storing anything, then persist the returned sanitized metadata.
  throw notImplemented('Media upload (LM-245)');
}

export async function deleteMedia() {
  throw notImplemented('Media deletion (LM-245)');
}
