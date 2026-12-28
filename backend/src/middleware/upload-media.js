import multer from 'multer';
import { MAX_MEDIA_BYTES } from '../lib/file-validation.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Multipart parsing for media uploads (LM-245).
 *
 * Files are buffered in memory so `validateMediaUpload()` can inspect the
 * leading bytes before anything is written to storage. Limits cap the file
 * size (matching the validator) and the number of surrounding form parts.
 *
 * Resource note: uploads already sit behind the global `/api` per-IP rate
 * limiter (see app.js, default 300 req / 15 min). A single request can still
 * buffer up to 50 MiB in memory, so concurrency can still exhaust the heap: a
 * tighter per-route limiter/concurrency cap or a streaming/object-storage
 * upload path is the planned follow-up.
 */
const MAX_FORM_FIELDS = 10;
const MAX_FORM_PARTS = 12;
const MAX_FIELD_BYTES = 1024;
const FILE_FIELD = 'file';

const upload = multer({
  storage: multer.memoryStorage(),
  // Browsers send multipart filenames as UTF-8; busboy defaults to latin1.
  defParamCharset: 'utf8',
  limits: {
    fileSize: MAX_MEDIA_BYTES,
    files: 1,
    fields: MAX_FORM_FIELDS,
    fieldSize: MAX_FIELD_BYTES,
    parts: MAX_FORM_PARTS,
  },
}).single(FILE_FIELD);

/** Map Multer/busboy failures onto the API's HttpError contract. */
function toUploadError(error) {
  if (!(error instanceof multer.MulterError)) {
    // Malformed multipart body (bad boundary, truncated stream, ...).
    return new HttpError(400, 'Invalid multipart upload', { code: 'INVALID_MULTIPART' });
  }

  switch (error.code) {
    case 'LIMIT_FILE_SIZE':
      return new HttpError(413, 'File exceeds the maximum allowed size', {
        code: 'FILE_TOO_LARGE',
        maxBytes: MAX_MEDIA_BYTES,
      });
    case 'LIMIT_UNEXPECTED_FILE':
      return new HttpError(400, `Upload a single file in the "${FILE_FIELD}" field`, {
        code: 'UNEXPECTED_FILE',
        field: FILE_FIELD,
      });
    case 'LIMIT_FILE_COUNT':
      return new HttpError(400, 'Only one file can be uploaded at a time', {
        code: 'TOO_MANY_FILES',
      });
    case 'LIMIT_FIELD_KEY':
    case 'LIMIT_FIELD_VALUE':
    case 'LIMIT_FIELD_COUNT':
    case 'LIMIT_PART_COUNT':
    default:
      return new HttpError(400, 'Invalid multipart upload', { code: 'INVALID_MULTIPART' });
  }
}

export function uploadSingleFile(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    // Drain any unread request bytes so the error response can be delivered
    // instead of the connection being reset mid-upload.
    req.resume();
    next(toUploadError(error));
  });
}
