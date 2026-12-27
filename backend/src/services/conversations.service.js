import { randomUUID } from 'node:crypto';
import { sanitizeMultilineText, sanitizeSingleLineText } from '@life-memory/shared';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { answerQuestion } from './rag.service.js';

/**
 * Conversations and messages persistence (LM-260).
 *
 * Every read is scoped by `user.id`; writes check ownership inside the
 * serialized store write. Missing and foreign conversations both return 404 so
 * the API never confirms that another account's session exists.
 *
 * When retrieval is implemented, every memory sent to a provider must pass
 * through services/ai-privacy.service.js (LM-280): buildAiContext() keeps only
 * the requesting owner's rows and minimizes fields, and training datasets must
 * use selectMemoriesForAi(..., { purpose: AI_PURPOSES.TRAINING }) so explicit
 * consent is enforced. Never query memories directly from an AI handler.
 */

export async function listConversations(user) {
  return db.listConversationsByUser(user.id);
}

export async function createConversation(user, { title } = {}) {
  const timestamp = new Date().toISOString();
  const cleanTitle = typeof title === 'string' ? sanitizeSingleLineText(title).trim() : '';
  return db.createConversation({
    id: randomUUID(),
    userId: user.id,
    title: cleanTitle || 'New conversation',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export async function getConversation(user, id) {
  const conversation = await db.findConversationForUser(id, user.id);
  if (!conversation) {
    throw new HttpError(404, 'Conversation not found');
  }
  return conversation;
}

export async function listMessages(user, conversationId) {
  const messages = await db.listMessagesForConversation(conversationId, user.id);
  if (!messages) {
    throw new HttpError(404, 'Conversation not found');
  }
  return messages;
}

/**
 * Store the user's message, then answer it from their own memories (LM-264/265).
 * The user message is persisted first; if the provider fails, the client gets a
 * 502 and can reload the thread without losing what they wrote.
 */
export async function sendMessage(user, conversationId, { content }) {
  const text = sanitizeMultilineText(content).trim();
  const message = await db.createMessageForConversation(conversationId, user.id, {
    id: randomUUID(),
    conversationId,
    userId: user.id,
    role: 'user',
    content: text,
    createdAt: new Date().toISOString(),
  });
  if (!message) {
    throw new HttpError(404, 'Conversation not found');
  }

  const answer = await answerQuestion(user, text);
  const reply = await db.createMessageForConversation(conversationId, user.id, {
    id: randomUUID(),
    conversationId,
    userId: user.id,
    role: 'assistant',
    content: answer.answer,
    sources: answer.sources,
    matched: answer.matched,
    model: answer.model,
    intent: answer.intent,
    createdAt: new Date().toISOString(),
  });

  return { message, reply };
}

export async function deleteConversation(user, id) {
  const deleted = await db.deleteConversationForUser(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Conversation not found');
  }
  return { deleted: true };
}
