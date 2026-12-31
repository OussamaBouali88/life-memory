import { Router } from 'express';
import {
  exportData,
  getAiPrivacy,
  updateAiPrivacy,
} from '../controllers/privacy.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { aiPrivacyUpdateSchema } from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/ai', getAiPrivacy);
router.put('/ai', validate(aiPrivacyUpdateSchema), updateAiPrivacy);
router.get('/export', exportData);

export default router;
