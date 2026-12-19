-- AI data privacy safeguards (LM-280).
-- Training consent is opt-in, defaults to false for existing rows, and the
-- timestamp records when the owner granted it (NULL while consent is absent).

ALTER TABLE "users"
    ADD COLUMN "ai_training_consent" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "ai_training_consent_at" TIMESTAMP(3);
