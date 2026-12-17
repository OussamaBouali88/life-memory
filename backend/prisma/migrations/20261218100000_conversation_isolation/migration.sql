-- LM-260: account isolation for AI conversations and messages.
-- The JSON store mirrors this shape until the data layer switches to Prisma.

-- Allow messages to reference (conversation id, owner) as one key.
ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_id_user_id_key" UNIQUE ("id", "user_id");

ALTER TABLE "messages" ADD COLUMN "user_id" UUID;

-- Backfill owner from the parent conversation before making it required.
UPDATE "messages" AS m
   SET "user_id" = c."user_id"
  FROM "conversations" AS c
 WHERE c."id" = m."conversation_id";

ALTER TABLE "messages" ALTER COLUMN "user_id" SET NOT NULL;

-- Replace the single-column FK with the composite one so a message can never
-- point at a conversation belonging to another account.
ALTER TABLE "messages" DROP CONSTRAINT "messages_conversation_id_fkey";

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_conversation_id_user_id_fkey"
  FOREIGN KEY ("conversation_id", "user_id")
  REFERENCES "conversations" ("id", "user_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "messages_user_id_created_at_idx" ON "messages" ("user_id", "created_at");
