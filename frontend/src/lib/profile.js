import { changePasswordSchema, updateProfileSchema } from '@life-memory/shared';

/** Map Zod issues to one user-facing message per form field. */
export function mapValidationErrors(issues) {
  const errors = {};
  for (const issue of issues ?? []) {
    const field = issue.path?.[0] ?? 'form';
    if (!errors[field]) errors[field] = issue.message;
  }
  return errors;
}

/**
 * Only send fields that actually changed, validated with the shared schema.
 * Returns { status: 'valid' | 'unchanged' | 'invalid', data?, errors }.
 */
export function validateProfileChanges(currentUser, form) {
  const displayName = String(form?.displayName ?? '').trim();
  const email = String(form?.email ?? '').trim().toLowerCase();
  const updates = {};

  if (displayName !== (currentUser?.displayName ?? '')) updates.displayName = displayName;
  if (email !== (currentUser?.email ?? '')) updates.email = email;

  if (Object.keys(updates).length === 0) {
    return { status: 'unchanged', errors: {} };
  }

  const parsed = updateProfileSchema.safeParse(updates);
  if (!parsed.success) {
    return { status: 'invalid', errors: mapValidationErrors(parsed.error.issues) };
  }
  return { status: 'valid', data: parsed.data, errors: {} };
}

/** Validate password fields, including matching confirmation. */
export function validatePasswordForm(form) {
  const parsed = changePasswordSchema.safeParse({
    currentPassword: String(form?.currentPassword ?? ''),
    newPassword: String(form?.newPassword ?? ''),
  });
  const errors = parsed.success ? {} : mapValidationErrors(parsed.error.issues);

  if (String(form?.newPassword ?? '') !== String(form?.confirmPassword ?? '')) {
    errors.confirmPassword = 'Passwords do not match';
  }

  if (Object.keys(errors).length > 0) {
    return { status: 'invalid', errors };
  }
  return { status: 'valid', data: parsed.data, errors: {} };
}

export function validateDeleteForm(form) {
  const password = String(form?.password ?? '');
  if (!password) {
    return { status: 'invalid', error: 'Enter your password to confirm.' };
  }
  if (!form?.confirmDelete) {
    return { status: 'invalid', error: 'Please confirm that you understand this action.' };
  }
  return { status: 'valid', password };
}

export function profileSavedMessage(verification) {
  return verification?.sent
    ? 'Profile updated. We sent a verification link to your new email address.'
    : 'Your profile has been updated.';
}

export function verificationResendFeedback(result) {
  if (result?.alreadyVerified) {
    return { tone: 'success', message: 'Your email address is already verified.' };
  }
  if (result?.sent) {
    return {
      tone: 'success',
      message: 'Verification email sent. Check your inbox for the confirmation link.',
    };
  }
  if (result?.cooldown) {
    return {
      tone: 'info',
      message: 'Please wait a minute before requesting another verification email.',
    };
  }
  if (result?.error) {
    return {
      tone: 'error',
      message: 'We could not send the verification email. Please try again later.',
    };
  }
  return { tone: 'info', message: 'No verification email was sent.' };
}
