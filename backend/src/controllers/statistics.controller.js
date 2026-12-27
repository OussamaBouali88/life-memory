import * as statisticsService from '../services/statistics.service.js';

export async function statistics(req, res) {
  res.json(await statisticsService.getStatistics(req.user));
}
