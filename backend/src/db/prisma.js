import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

/**
 * Lazily created Prisma client for the pgvector writes. The HTTP API still
 * runs on the JSON store; this client is only used by the embedding sync
 * (LM-262) and the semantic retriever when DATABASE_URL is configured.
 */
let client = null;

export function getPrisma() {
  if (!env.DATABASE_URL) return null;
  if (!client) {
    client = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  }
  return client;
}
