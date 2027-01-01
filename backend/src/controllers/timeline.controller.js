import * as timelineService from '../services/timeline.service.js';

export async function getTimeline(req, res) {
  const timeline = await timelineService.getTimeline(req.user, res.locals.query);
  res.json(timeline);
}

export async function listTimelineYears(req, res) {
  res.json(await timelineService.listTimelineYears(req.user));
}
