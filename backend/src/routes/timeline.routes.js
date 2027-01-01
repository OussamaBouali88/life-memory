import { Router } from 'express';
import { getTimeline } from '../controllers/timeline.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { timelineQuerySchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(timelineQuerySchema, 'query'), getTimeline);

export default router;
