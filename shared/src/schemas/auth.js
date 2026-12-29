import { z } from 'zod';
import { sanitizedTextSchema } from '../sanitize.js';

/** Common building blocks, reused across schemas. */
export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address');
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128);
/** Refresh tokens are opaque strings; cap length to reject oversized payloads. */
const refreshTokenSchema = z.string().min(1).max(512);

/** POST /api/auth/register */
export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: sanitizedTextSchema({ min: 2, max: 80 }).optional(),
  })
  .strict();

/** POST /api/auth/login */
export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

/** POST /api/auth/refresh */
export const refreshSchema = z
  .object({
    refreshToken: refreshTokenSchema.optional(),
  })
  .strict();

/** PATCH /api/auth/me */
export const updateProfileSchema = z
  .object({
    email: emailSchema.optional(),
    displayName: sanitizedTextSchema({
      min: 2,
      max: 80,
      message: 'Name must be at least 2 characters',
    }).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

/** PUT /api/auth/me/password */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: passwordSchema,
  })
  .strict()
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from the current one',
  });

/** DELETE /api/auth/me */
export const deleteAccountSchema = z
  .object({
    password: z.string().min(1, 'Password is required to delete the account').max(128),
  })
  .strict();

/**
 * One-time tokens (email verification / password reset) are 43-char base64url
 * strings. A minimum length keeps obviously malformed input out of the DB.
 */
export const oneTimeTokenSchema = z
  .string()
  .trim()
  .min(20, 'This link is invalid or incomplete')
  .max(200);

/** POST /api/auth/forgot-password */
export const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

/** POST /api/auth/reset-password */
export const resetPasswordSchema = z
  .object({
    token: oneTimeTokenSchema,
    password: passwordSchema,
  })
  .strict();

/** POST /api/auth/verify-email */
export const verifyEmailSchema = z
  .object({
    token: oneTimeTokenSchema,
  })
  .strict();
