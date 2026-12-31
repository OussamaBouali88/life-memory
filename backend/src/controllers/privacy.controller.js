import * as aiPrivacyService from '../services/ai-privacy.service.js';
import * as exportService from '../services/export.service.js';

export async function getAiPrivacy(req, res) {
  res.json({ aiPrivacy: aiPrivacyService.getAiPrivacySettings(req.user) });
}

export async function updateAiPrivacy(req, res) {
  const aiPrivacy = await aiPrivacyService.updateAiPrivacySettings(req.user, req.body);
  res.json({ aiPrivacy });
}

/** GET /api/privacy/export — download all personal data as JSON (LM-278). */
export async function exportData(req, res) {
  const data = await exportService.exportAccountData(req.user);
  const date = data.exportedAt.slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="life-memory-export-${date}.json"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(data, null, 2));
}
