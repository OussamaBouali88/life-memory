import * as authService from '../services/auth.service.js';
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from '../lib/refresh-cookie.js';

/** Strip the refresh token before a session ever reaches a JSON body. */
function publicSession(session) {
  const { accessToken, tokenType, expiresIn, refreshTokenExpiresAt } = session.tokens;
  return {
    ...session,
    tokens: {
      accessToken,
      tokenType,
      expiresIn,
      ...(refreshTokenExpiresAt ? { refreshTokenExpiresAt } : {}),
    },
  };
}

function sendSession(res, session, status = 200) {
  setRefreshCookie(res, session.tokens.refreshToken);
  res.status(status).json(publicSession(session));
}

function presentedRefreshToken(req) {
  return readRefreshCookie(req) ?? req.body?.refreshToken;
}

export async function register(req, res) {
  const session = await authService.register(req.body);
  sendSession(res, session, 201);
}

export async function login(req, res) {
  const session = await authService.login(req.body);
  sendSession(res, session);
}

export async function refresh(req, res) {
  const session = await authService.refresh(presentedRefreshToken(req));
  sendSession(res, session);
}

export async function logout(req, res) {
  await authService.logout(presentedRefreshToken(req));
  clearRefreshCookie(res);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: authService.getProfile(req.user) });
}

export async function updateProfile(req, res) {
  const { user, verification } = await authService.updateProfile(req.user, req.body);
  res.json({ user, ...(verification ? { verification } : {}) });
}

export async function changePassword(req, res) {
  const session = await authService.changePassword(req.user, req.body);
  sendSession(res, session);
}

export async function deleteAccount(req, res) {
  const result = await authService.deleteAccount(req.user, req.body);
  clearRefreshCookie(res);
  res.json(result);
}

export async function forgotPassword(req, res) {
  const result = await authService.requestPasswordReset(req.body);
  res.json(result);
}

export async function resetPassword(req, res) {
  const session = await authService.resetPassword(req.body);
  sendSession(res, session);
}

export async function verifyEmail(req, res) {
  const user = await authService.verifyEmail(req.body);
  res.json({ user });
}

export async function resendVerification(req, res) {
  const result = await authService.resendVerification(req.user);
  res.json(result);
}
