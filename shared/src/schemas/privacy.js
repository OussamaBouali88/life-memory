import { z } from 'zod';

/**
 * AI privacy preferences (LM-280).
 *
 * Private memories stay private by default. Opting them into AI model training
 * requires an explicit boolean from the owner; there is no implicit or partial
 * form of consent.
 */
export const aiPrivacyUpdateSchema = z
  .object({
    aiTrainingConsent: z.boolean(),
  })
  .strict();
