import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mapValidationErrors,
  profileSavedMessage,
  validateDeleteForm,
  validatePasswordForm,
  validateProfileChanges,
  verificationResendFeedback,
} from '../src/lib/profile.js';

const currentUser = { displayName: 'Alice', email: 'alice@example.com' };

test('validateProfileChanges treats identical/normalized values as unchanged', () => {
  assert.deepEqual(
    validateProfileChanges(currentUser, { displayName: ' Alice ', email: ' ALICE@Example.com ' }),
    { status: 'unchanged', errors: {} },
  );
});

test('validateProfileChanges sends only changed fields and normalizes them', () => {
  const nameOnly = validateProfileChanges(currentUser, {
    displayName: '  Alice Smith ',
    email: 'alice@example.com',
  });
  assert.deepEqual(nameOnly, {
    status: 'valid',
    data: { displayName: 'Alice Smith' },
    errors: {},
  });

  const emailOnly = validateProfileChanges(currentUser, {
    displayName: 'Alice',
    email: ' ALICE.NEW@Example.com ',
  });
  assert.deepEqual(emailOnly, {
    status: 'valid',
    data: { email: 'alice.new@example.com' },
    errors: {},
  });
});

test('validateProfileChanges rejects invalid names and emails with field errors', () => {
  const shortName = validateProfileChanges(currentUser, {
    displayName: ' A ',
    email: 'alice@example.com',
  });
  assert.equal(shortName.status, 'invalid');
  assert.ok(shortName.errors.displayName);

  const badEmail = validateProfileChanges(currentUser, {
    displayName: 'Alice Smith',
    email: 'not-an-email',
  });
  assert.equal(badEmail.status, 'invalid');
  assert.deepEqual(Object.keys(badEmail.errors), ['email']);
});

test('validatePasswordForm enforces shared schema and confirmation match', () => {
  assert.deepEqual(
    validatePasswordForm({
      currentPassword: 'OldPassword1',
      newPassword: 'NewPassword2',
      confirmPassword: 'NewPassword2',
    }),
    {
      status: 'valid',
      data: { currentPassword: 'OldPassword1', newPassword: 'NewPassword2' },
      errors: {},
    },
  );

  const missingCurrent = validatePasswordForm({
    currentPassword: '',
    newPassword: 'NewPassword2',
    confirmPassword: 'NewPassword2',
  });
  assert.equal(missingCurrent.status, 'invalid');
  assert.ok(missingCurrent.errors.currentPassword);

  const tooShort = validatePasswordForm({
    currentPassword: 'OldPassword1',
    newPassword: 'short',
    confirmPassword: 'short',
  });
  assert.equal(tooShort.status, 'invalid');
  assert.match(tooShort.errors.newPassword, /at least 8/);

  const same = validatePasswordForm({
    currentPassword: 'SamePassword1',
    newPassword: 'SamePassword1',
    confirmPassword: 'SamePassword1',
  });
  assert.equal(same.status, 'invalid');
  assert.match(same.errors.newPassword, /different/);

  const mismatch = validatePasswordForm({
    currentPassword: 'OldPassword1',
    newPassword: 'NewPassword2',
    confirmPassword: 'NewPassword3',
  });
  assert.equal(mismatch.status, 'invalid');
  assert.equal(mismatch.errors.confirmPassword, 'Passwords do not match');
});

test('mapValidationErrors keeps the first message per field and falls back to form', () => {
  assert.deepEqual(
    mapValidationErrors([
      { path: ['email'], message: 'first' },
      { path: ['email'], message: 'second' },
      { path: [], message: 'form error' },
      { message: 'missing path' },
    ]),
    { email: 'first', form: 'form error' },
  );
});

test('validateDeleteForm requires a password and explicit confirmation', () => {
  assert.deepEqual(validateDeleteForm({ password: '', confirmDelete: true }), {
    status: 'invalid',
    error: 'Enter your password to confirm.',
  });
  assert.deepEqual(validateDeleteForm({ password: 'secret', confirmDelete: false }), {
    status: 'invalid',
    error: 'Please confirm that you understand this action.',
  });
  assert.deepEqual(validateDeleteForm({ password: 'secret', confirmDelete: true }), {
    status: 'valid',
    password: 'secret',
  });
});

test('profile and verification feedback messages match backend outcomes', () => {
  assert.match(profileSavedMessage({ sent: true }), /verification link/);
  assert.equal(profileSavedMessage(null), 'Your profile has been updated.');
  assert.equal(profileSavedMessage({ sent: false }), 'Your profile has been updated.');

  assert.equal(verificationResendFeedback({ alreadyVerified: true }).tone, 'success');
  assert.equal(verificationResendFeedback({ sent: true }).tone, 'success');
  assert.equal(verificationResendFeedback({ cooldown: true }).tone, 'info');
  assert.equal(verificationResendFeedback({ error: true }).tone, 'error');
  assert.equal(verificationResendFeedback({}).tone, 'info');
});
