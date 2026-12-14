import * as memoryService from '../services/memory.service.js';

export async function createMemory(req, res) {
  const memory = await memoryService.createMemory(req.user, req.body);
  res.status(201).json({ memory });
}

export async function listMemories(req, res) {
  const result = await memoryService.listMemories(req.user, res.locals.query);
  res.json(result);
}

export async function getMemory(req, res) {
  // The ownership guard loaded this row for req.user; never trust a raw id here.
  res.json({ memory: req.resource });
}

export async function updateMemory(req, res) {
  const memory = await memoryService.updateMemory(req.user, req.params.id, req.body);
  res.json({ memory });
}

export async function deleteMemory(req, res) {
  await memoryService.deleteMemory(req.user, req.params.id);
  res.status(204).end();
}
