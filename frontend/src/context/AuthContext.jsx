import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { clearSession, getSession, setSession } from '../lib/session.js';

const AuthContext = createContext(null);

/** Flatten the API payload ({ user, tokens }) into one stored session object. */
function persistSession(data) {
  const session = { user: data.user, ...(data.tokens ?? {}) };
  setSession(session);
  return session;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => getSession()?.user ?? null);
  const [booting, setBooting] = useState(() => Boolean(getSession()?.accessToken));

  // Restore the session on reload and make sure the token is still valid.
  useEffect(() => {
    if (!getSession()?.accessToken) {
      setBooting(false);
      return undefined;
    }

    let active = true;

    api
      .get('/api/auth/me')
      .then(({ data }) => {
        if (!active) return;
        setUser(data.user);
        setSession({ ...(getSession() ?? {}), user: data.user });
      })
      .catch(() => {
        if (!active) return;
        clearSession();
        setUser(null);
      })
      .finally(() => {
        if (active) setBooting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function rememberUser(nextUser) {
    setUser(nextUser);
    if (getSession()) {
      setSession({ ...getSession(), user: nextUser });
    }
  }

  async function register(values) {
    const { data } = await api.post('/api/auth/register', values);
    persistSession(data);
    setUser(data.user);
    return data;
  }

  async function login(values) {
    const { data } = await api.post('/api/auth/login', values);
    persistSession(data);
    setUser(data.user);
    return data.user;
  }

  async function refreshUser() {
    if (!getSession()?.accessToken) return null;
    const { data } = await api.get('/api/auth/me');
    rememberUser(data.user);
    return data.user;
  }

  async function updateProfile(values) {
    const { data } = await api.patch('/api/auth/me', values);
    rememberUser(data.user);
    return data;
  }

  async function changePassword(values) {
    const { data } = await api.put('/api/auth/me/password', values);
    persistSession(data);
    setUser(data.user);
    return data.user;
  }

  async function deleteAccount(password) {
    await api.delete('/api/auth/me', { data: { password } });
    clearSession();
    setUser(null);
  }

  /** LM-227: password recovery + verification. */
  async function requestPasswordReset(email) {
    const { data } = await api.post('/api/auth/forgot-password', { email });
    return data;
  }

  async function resetPassword(values) {
    const { data } = await api.post('/api/auth/reset-password', values);
    persistSession(data);
    setUser(data.user);
    return data.user;
  }

  async function verifyEmail(token) {
    const { data } = await api.post('/api/auth/verify-email', { token });
    if (getSession()) rememberUser(data.user);
    return data.user;
  }

  async function resendVerification() {
    const { data } = await api.post('/api/auth/verify-email/resend');
    return data;
  }

  function logout() {
    const refreshToken = getSession()?.refreshToken;
    // Clear locally first so callers can navigate immediately; revoking the
    // server-side family is best-effort and must not block logout.
    clearSession();
    setUser(null);
    if (refreshToken) {
      api.post('/api/auth/logout', { refreshToken }).catch(() => {});
    }
  }

  const value = useMemo(
    () => ({
      user,
      booting,
      register,
      login,
      logout,
      refreshUser,
      updateProfile,
      changePassword,
      deleteAccount,
      requestPasswordReset,
      resetPassword,
      verifyEmail,
      resendVerification,
    }),
    [user, booting],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}
