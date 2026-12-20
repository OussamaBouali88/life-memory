import { Router } from 'express';
import {
  createConversation,
  listConversations,
  listMessages,
  sendMessage,
} from '../controllers/conversations.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createConversationSchema,
  idParamSchema,
  sendMessageSchema,
} from '@life-memory/shared';

const router = Router();

router.use(requireAuth);

router.get('/', listConversations);
router.post('/', validate(createConversationSchema), createConversation);
router.get('/:id/messages', validate(idParamSchema, 'params'), listMessages);
router.post(
  '/:id/messages',
  validate(idParamSchema, 'params'),
  validate(sendMessageSchema),
  sendMessage,
);

export default router;
