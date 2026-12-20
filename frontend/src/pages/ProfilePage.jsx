import {
  Monitor,
  Moon,
  Sun,
  UserRound,
  AlertTriangle,
  KeyRound,
  Mail,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '../components/ui/Alert.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import {
  profileSavedMessage,
  validateDeleteForm,
  validatePasswordForm,
  validateProfileChanges,
  verificationResendFeedback,
} from '../lib/profile.js';

const themeOptions = [
  { value: 'light', label: 'Light', description: 'Bright and clear', Icon: Sun },
  { value: 'dark', label: 'Dark', description: 'Easy on the eyes', Icon: Moon },
  { value: 'system', label: 'System', description: 'Match your device', Icon: Monitor },
];

export function ProfilePage() {
  const { user, updateProfile, changePassword, deleteAccount, resendVerification } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  const [profile, setProfile] = useState({
    displayName: user?.displayName ?? '',
    email: user?.email ?? '',
  });
  const [profileErrors, setProfileErrors] = useState({});
  const [profileFeedback, setProfileFeedback] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwords, setPasswords] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [passwordErrors, setPasswordErrors] = useState({});
  const [passwordFeedback, setPasswordFeedback] = useState(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [deletePassword, setDeletePassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [verificationFeedback, setVerificationFeedback] = useState(null);
  const [sendingVerification, setSendingVerification] = useState(false);

  // Keep the form in sync when the user record changes (e.g. after saving).
  useEffect(() => {
    setProfile({ displayName: user?.displayName ?? '', email: user?.email ?? '' });
  }, [user]);

  function updateProfileField(field) {
    return (event) => {
      const { value } = event.target;
      setProfile((current) => ({ ...current, [field]: value }));
      setProfileErrors((current) => ({ ...current, [field]: undefined }));
      setProfileFeedback(null);
    };
  }

  async function handleProfileSubmit(event) {
    event.preventDefault();
    setProfileFeedback(null);

    const validation = validateProfileChanges(user, profile);
    if (validation.status === 'invalid') {
      setProfileErrors(validation.errors);
      return;
    }
    if (validation.status === 'unchanged') {
      setProfileErrors({});
      setProfileFeedback({ tone: 'info', message: 'Your profile is already up to date.' });
      return;
    }

    setProfileErrors({});
    setSavingProfile(true);
    try {
      const { verification } = await updateProfile(validation.data);
      setVerificationFeedback(null);
      setProfileFeedback({
        tone: 'success',
        message: profileSavedMessage(verification),
      });
    } catch (error) {
      setProfileFeedback({
        tone: 'error',
        message: error.response?.data?.error ?? 'Could not update your profile. Please try again.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleResendVerification() {
    setVerificationFeedback(null);
    setSendingVerification(true);
    try {
      const result = await resendVerification();
      setVerificationFeedback(verificationResendFeedback(result));
    } catch (error) {
      setVerificationFeedback({
        tone: 'error',
        message: error.response?.data?.error ?? 'We could not send the verification email. Please try again later.',
      });
    } finally {
      setSendingVerification(false);
    }
  }

  function updatePasswordField(field) {
    return (event) => {
      const { value } = event.target;
      setPasswords((current) => ({ ...current, [field]: value }));
      setPasswordErrors((current) => ({ ...current, [field]: undefined }));
      setPasswordFeedback(null);
    };
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    setPasswordFeedback(null);

    const validation = validatePasswordForm(passwords);
    if (validation.status === 'invalid') {
      setPasswordErrors(validation.errors);
      return;
    }

    setPasswordErrors({});
    setSavingPassword(true);
    try {
      await changePassword(validation.data);
      setPasswords({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordFeedback({ tone: 'success', message: 'Your password has been changed.' });
    } catch (error) {
      setPasswordFeedback({
        tone: 'error',
        message: error.response?.data?.error ?? 'Could not change your password. Please try again.',
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleDelete(event) {
    event.preventDefault();
    setDeleteError('');

    const validation = validateDeleteForm({ password: deletePassword, confirmDelete });
    if (validation.status === 'invalid') {
      setDeleteError(validation.error);
      return;
    }

    setDeleting(true);
    try {
      await deleteAccount(validation.password);
      navigate('/login', { replace: true });
    } catch (error) {
      setDeleteError(error.response?.data?.error ?? 'Could not delete your account. Please try again.');
      setDeleting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Profile &amp; settings</h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Manage your details, your password and your account.
        </p>
      </header>

      <Card className="p-6 sm:p-8">
        <div className="flex items-center gap-4">
          <Avatar name={user?.displayName} email={user?.email} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold text-slate-900 dark:text-white">
              {user?.displayName}
            </p>
            <p className="truncate text-sm text-slate-500 dark:text-slate-400">{user?.email}</p>
          </div>
        </div>

        {user && !user.emailVerified && (
          <div className="mt-5 space-y-3">
            <Alert tone="info">
              Your email address is not verified yet. Check your inbox for the confirmation link.
            </Alert>
            {verificationFeedback && (
              <Alert tone={verificationFeedback.tone}>{verificationFeedback.message}</Alert>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={sendingVerification}
              onClick={handleResendVerification}
            >
              <Mail className="size-4" aria-hidden="true" />
              Resend verification email
            </Button>
          </div>
        )}

        <form onSubmit={handleProfileSubmit} className="mt-6 space-y-4" noValidate>
          <div className="flex items-center gap-2">
            <UserRound className="size-4 text-brand-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-700 uppercase dark:text-slate-200">
              Personal details
            </h2>
          </div>

          {profileFeedback && <Alert tone={profileFeedback.tone}>{profileFeedback.message}</Alert>}

          <Input
            label="Display name"
            value={profile.displayName}
            onChange={updateProfileField('displayName')}
            error={profileErrors.displayName}
            autoComplete="name"
            icon={UserRound}
          />
          <Input
            label="Email"
            type="email"
            value={profile.email}
            onChange={updateProfileField('email')}
            error={profileErrors.email}
            autoComplete="email"
            icon={Mail}
          />

          <div className="flex justify-end">
            <Button type="submit" loading={savingProfile}>
              Save changes
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <Sun className="size-4 text-brand-600" aria-hidden="true" />
          <h2
            id="appearance-heading"
            className="text-sm font-semibold tracking-wide text-slate-700 uppercase dark:text-slate-200"
          >
            Appearance
          </h2>
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Choose how Life Memory looks on this device.
        </p>

        <div
          role="radiogroup"
          aria-labelledby="appearance-heading"
          className="mt-5 grid gap-3 sm:grid-cols-3"
        >
          {themeOptions.map(({ value, label, description, Icon }) => {
            const selected = theme === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setTheme(value)}
                className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${
                  selected
                    ? 'border-brand-500 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-100'
                    : 'border-slate-200 bg-surface-0 text-slate-700 hover:bg-surface-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{label}</span>
                  <span className="block truncate text-xs opacity-75">{description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <Card className="p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-brand-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold tracking-wide text-slate-700 uppercase dark:text-slate-200">
            Password
          </h2>
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Changing your password signs out every other session.
        </p>

        <form onSubmit={handlePasswordSubmit} className="mt-5 space-y-4" noValidate>
          {passwordFeedback && <Alert tone={passwordFeedback.tone}>{passwordFeedback.message}</Alert>}

          <PasswordInput
            label="Current password"
            value={passwords.currentPassword}
            onChange={updatePasswordField('currentPassword')}
            error={passwordErrors.currentPassword}
            autoComplete="current-password"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordInput
              label="New password"
              value={passwords.newPassword}
              onChange={updatePasswordField('newPassword')}
              error={passwordErrors.newPassword}
              autoComplete="new-password"
              hint="At least 8 characters."
            />
            <PasswordInput
              label="Confirm new password"
              value={passwords.confirmPassword}
              onChange={updatePasswordField('confirmPassword')}
              error={passwordErrors.confirmPassword}
              autoComplete="new-password"
            />
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="secondary" loading={savingPassword}>
              Update password
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6 ring-rose-200 sm:p-8 dark:ring-rose-500/30">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Delete account</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Permanently delete your account and every memory attached to it. This cannot be undone.
            </p>
          </div>
        </div>

        <form onSubmit={handleDelete} className="mt-5 space-y-4" noValidate>
          {deleteError && <Alert tone="error">{deleteError}</Alert>}

          <PasswordInput
            label="Confirm with your password"
            value={deletePassword}
            onChange={(event) => {
              setDeletePassword(event.target.value);
              setDeleteError('');
            }}
            autoComplete="current-password"
            icon={ShieldCheck}
          />

          <label className="flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={confirmDelete}
              onChange={(event) => {
                setConfirmDelete(event.target.checked);
                setDeleteError('');
              }}
              className="mt-0.5 size-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 dark:border-white/20 dark:bg-white/5"
            />
            I understand that my account and all my memories will be permanently deleted.
          </label>

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="danger"
              loading={deleting}
              disabled={!deletePassword || !confirmDelete}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Delete my account
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
