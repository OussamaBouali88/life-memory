import { Router } from 'express';
import { deleteMedia, listMedia, uploadMedia } from '../controllers/media.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { mediaIdParamSchema, memoryIdParamSchema } from '@life-memory/shared';

// Self-protect this router as well as relying on the parent memories router so
// a future mount-order change cannot leave media endpoints unauthenticated.
const router = Router();

router.use(requireAuth);

router.get('/:memoryId/media', validate(memoryIdParamSchema, 'params'), listMedia);
router.post('/:memoryId/media', validate(memoryIdParamSchema, 'params'), uploadMedia);
router.delete('/:memoryId/media/:mediaId', validate(mediaIdParamSchema, 'params'), deleteMedia);

export default router;
