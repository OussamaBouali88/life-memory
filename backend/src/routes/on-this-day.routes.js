import { Router } from 'express';
import { getOnThisDay } from '../controllers/timeline.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { onThisDayQuerySchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(onThisDayQuerySchema, 'query'), getOnThisDay);

export default router;
