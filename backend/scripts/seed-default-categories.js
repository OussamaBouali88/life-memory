/**
 * Backfill default categories for existing accounts (LM-247).
 *
 * Idempotent: skips any default category a user already has (case-insensitive),
 * so it is safe to run repeatedly. Uses the same JSON store as the API.
 *
 *   STORE_FILE=/path/to/db.json node scripts/seed-default-categories.js
 */
import { db } from '../src/db/store.js';
import { seedDefaultCategories } from '../src/lib/default-categories.js';

let created = 0;
let users = 0;

for (const userId of await db.listUserIds()) {
  users += 1;
  created += await seedDefaultCategories(userId);
}

console.log(`Default categories seeded: ${created} new rows across ${users} accounts.`);
