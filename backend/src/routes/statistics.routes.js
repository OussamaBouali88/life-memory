import { Router } from 'express';
import { statistics } from '../controllers/statistics.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);

router.get('/', statistics);

export default router;
