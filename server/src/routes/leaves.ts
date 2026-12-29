import { Router } from 'express';
import { requirePermission } from '../auth/requireAuth.js';
import { createLeaveSchema, listQuerySchema, previewSchema, respondSchema } from '../domain/schemas.js';
import * as leaves from '../services/leaveService.js';

export const leavesRouter = Router();
const canApply = requirePermission('leave.apply');

leavesRouter.post('/', canApply, async (req, res) => {
  const input = createLeaveSchema.parse(req.body);
  res.status(201).json(await leaves.submit(req.user!, input));
});

leavesRouter.post('/preview', canApply, async (req, res) => {
  res.json(await leaves.preview(req.user!, previewSchema.parse(req.body)));
});

leavesRouter.get('/mine', async (req, res) => {
  const { status } = listQuerySchema.parse(req.query);
  res.json(await leaves.listMine(req.user!, status));
});

leavesRouter.get('/cover-options', async (req, res) => {
  res.json(await leaves.coverOptions(req.user!));
});

leavesRouter.put('/:id/handover', canApply, async (req, res) => {
  res.json(await leaves.saveHandover(req.user!, String(req.params.id), leaves.handoverSchema.parse(req.body)));
});

leavesRouter.get('/:id', async (req, res) => {
  res.json(await leaves.getDetail(req.user!, req.params.id));
});

leavesRouter.put('/:id', canApply, async (req, res) => {
  res.json(await leaves.edit(req.user!, String(req.params.id), createLeaveSchema.parse(req.body)));
});

leavesRouter.post('/:id/cancel', async (req, res) => {
  res.json(await leaves.cancel(req.user!, req.params.id));
});

leavesRouter.post('/:id/remind', async (req, res) => {
  res.json(await leaves.remind(req.user!, req.params.id));
});

leavesRouter.post('/:id/respond', async (req, res) => {
  const input = respondSchema.parse(req.body);
  res.json(await leaves.respond(req.user!, req.params.id, input));
});
