import * as authService from '../services/auth.service.js';

export async function register(req, res) {
  const session = await authService.register(req.body);
  res.status(201).json(session);
}

export async function login(req, res) {
  const session = await authService.login(req.body);
  res.json(session);
}

export async function refresh(req, res) {
  const session = await authService.refresh(req.body.refreshToken);
  res.json(session);
}

export async function logout(req, res) {
  await authService.logout(req.body?.refreshToken);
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
  res.json(session);
}

export async function deleteAccount(req, res) {
  const result = await authService.deleteAccount(req.user, req.body);
  res.json(result);
}

export async function forgotPassword(req, res) {
  const result = await authService.requestPasswordReset(req.body);
  res.json(result);
}

export async function resetPassword(req, res) {
  const session = await authService.resetPassword(req.body);
  res.json(session);
}

export async function verifyEmail(req, res) {
  const user = await authService.verifyEmail(req.body);
  res.json({ user });
}

export async function resendVerification(req, res) {
  const result = await authService.resendVerification(req.user);
  res.json(result);
}
