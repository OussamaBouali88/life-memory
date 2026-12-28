import { Router } from 'express';
import { deleteMedia, listMedia, uploadMedia } from '../controllers/media.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadSingleFile } from '../middleware/upload-media.js';
import { validate } from '../middleware/validate.js';
import { mediaIdParamSchema, memoryIdParamSchema } from '@life-memory/shared';

// Self-protect this router as well as relying on the parent memories router so
// a future mount-order change cannot leave media endpoints unauthenticated.
const router = Router();

router.use(requireAuth);

// Path ids are validated before parsing multipart bodies or touching storage.
router.get('/:memoryId/media', validate(memoryIdParamSchema, 'params'), listMedia);
router.post(
  '/:memoryId/media',
  validate(memoryIdParamSchema, 'params'),
  uploadSingleFile,
  uploadMedia,
);
router.delete('/:memoryId/media/:mediaId', validate(mediaIdParamSchema, 'params'), deleteMedia);

export default router;
