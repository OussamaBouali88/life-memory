import { HttpError } from '../lib/http-error.js';

/**
 * Placeholder routes for the AI assistant (Epic 07). Conversations and messages
 * share the same shape as the Prisma models; the RAG logic lands in LM-260+.
 *
 * When retrieval is implemented, every memory sent to a provider must pass
 * through services/ai-privacy.service.js (LM-280): buildAiContext() keeps only
 * the requesting owner's rows and minimizes fields, and training datasets must
 * use selectMemoriesForAi(..., { purpose: AI_PURPOSES.TRAINING }) so explicit
 * consent is enforced. Never query memories directly from an AI handler.
 */
const notImplemented = (feature) => new HttpError(501, `${feature} is not implemented yet`);

export async function listConversations() {
  throw notImplemented('Listing conversations (LM-260)');
}

export async function createConversation() {
  throw notImplemented('Creating conversations (LM-260)');
}

export async function listMessages() {
  throw notImplemented('Reading messages (LM-260)');
}

export async function sendMessage() {
  throw notImplemented('Sending messages (LM-260)');
}
