import { Router } from 'express';
import { db } from '../db/store.js';
import {
  createMemory,
  deleteMemory,
  getMemory,
  listMemories,
  updateMemory,
} from '../controllers/memory.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { requireOwnership } from '../middleware/requireOwnership.js';
import { validate } from '../middleware/validate.js';
import {
  createMemorySchema,
  idParamSchema,
  paginationSchema,
  updateMemorySchema,
} from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', validate(paginationSchema, 'query'), listMemories);
router.post('/', validate(createMemorySchema), createMemory);

router.get(
  '/:id',
  validate(idParamSchema, 'params'),
  requireOwnership((id, userId) => db.findMemoryForUser(id, userId)),
  getMemory,
);
router.patch('/:id', validate(idParamSchema, 'params'), validate(updateMemorySchema), updateMemory);
router.delete('/:id', validate(idParamSchema, 'params'), deleteMemory);

export default router;
