import * as aiPrivacyService from '../services/ai-privacy.service.js';

export async function getAiPrivacy(req, res) {
  res.json({ aiPrivacy: aiPrivacyService.getAiPrivacySettings(req.user) });
}

export async function updateAiPrivacy(req, res) {
  const aiPrivacy = await aiPrivacyService.updateAiPrivacySettings(req.user, req.body);
  res.json({ aiPrivacy });
}
