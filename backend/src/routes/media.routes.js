import { Router } from 'express';
import {
  deleteMedia,
  downloadMedia,
  listMedia,
  uploadMedia,
} from '../controllers/media.controller.js';
import { db } from '../db/store.js';
import { requireAuth } from '../middleware/auth.js';
import { requireOwnership } from '../middleware/requireOwnership.js';
import { uploadSingleFile } from '../middleware/upload-media.js';
import { validate } from '../middleware/validate.js';
import { mediaIdParamSchema, memoryIdParamSchema } from '@life-memory/shared';

// Self-protect this router as well as relying on the parent memories router so
// a future mount-order change cannot leave media endpoints unauthenticated.
const router = Router();

router.use(requireAuth);

// Path ids are validated before parsing multipart bodies or touching storage.
router.get('/:memoryId/media', validate(memoryIdParamSchema, 'params'), listMedia);
// Reject foreign/missing memories before Multer buffers up to 50 MiB in memory;
// the service re-checks ownership inside the write (LM-272).
router.post(
  '/:memoryId/media',
  validate(memoryIdParamSchema, 'params'),
  requireOwnership((id, userId) => db.findMemoryForUser(id, userId), {
    param: 'memoryId',
    message: 'Memory not found',
  }),
  uploadSingleFile,
  uploadMedia,
);
// Private file access (LM-276): owner-scoped and authenticated, never static.
router.get(
  '/:memoryId/media/:mediaId/file',
  validate(mediaIdParamSchema, 'params'),
  downloadMedia,
);
router.delete('/:memoryId/media/:mediaId', validate(mediaIdParamSchema, 'params'), deleteMedia);

export default router;
