import { db, publicUser } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Personal data export (LM-278).
 *
 * Returns every record the signed-in account owns in a portable JSON document.
 * Credentials (password hashes, access/refresh tokens, one-time links) and
 * internal filesystem paths are deliberately excluded.
 */

function sanitizeMediaFile(file) {
  const { storagePath, ...metadata } = file;
  // storagePath is an internal server path, never part of the user's data.
  void storagePath;
  return metadata;
}

export async function exportAccountData(user) {
  if (!user?.id) {
    throw new HttpError(401, 'Authentication required');
  }

  const [memories, categories, tags, mediaFiles, conversations] = await Promise.all([
    db.listMemoriesByUser(user.id),
    db.listCategoriesByUser(user.id),
    db.listTagsByUser(user.id),
    db.listMediaByUser(user.id),
    db.listConversationsByUser(user.id),
  ]);

  const chat = await Promise.all(
    conversations.map(async (conversation) => ({
      ...conversation,
      messages: await db.listMessagesForConversation(conversation.id, user.id),
    })),
  );

  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    user: publicUser(user),
    memories,
    categories,
    tags,
    mediaFiles: mediaFiles.map(sanitizeMediaFile),
    conversations: chat,
  };
}
