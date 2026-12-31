import { Router } from 'express';
import { health } from '../controllers/health.controller.js';
import authRoutes from './auth.routes.js';
import categoriesRoutes from './categories.routes.js';
import conversationsRoutes from './conversations.routes.js';
import favoritesRoutes from './favorites.routes.js';
import mediaRoutes from './media.routes.js';
import memoryRoutes from './memory.routes.js';
import onThisDayRoutes from './on-this-day.routes.js';
import privacyRoutes from './privacy.routes.js';
import searchRoutes from './search.routes.js';
import statisticsRoutes from './statistics.routes.js';
import tagsRoutes from './tags.routes.js';
import timelineRoutes from './timeline.routes.js';

const router = Router();

router.get('/health', health);
router.use('/auth', authRoutes);
router.use('/memories', memoryRoutes);
router.use('/memories', mediaRoutes);
router.use('/categories', categoriesRoutes);
router.use('/tags', tagsRoutes);
router.use('/favorites', favoritesRoutes);
router.use('/search', searchRoutes);
router.use('/timeline', timelineRoutes);
router.use('/on-this-day', onThisDayRoutes);
router.use('/statistics', statisticsRoutes);
router.use('/privacy', privacyRoutes);
router.use('/conversations', conversationsRoutes);

export default router;
