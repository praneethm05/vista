import { Router } from 'express';
import { requirePermission } from '../auth/requireAuth.js';
import { actionSchema, approvalQuerySchema, bulkSchema } from '../domain/schemas.js';
import * as approvals from '../services/approvalService.js';
import * as leaves from '../services/leaveService.js';

export const approvalsRouter = Router();
approvalsRouter.use(requirePermission('approvals.decide'));

approvalsRouter.get('/', async (req, res) => {
  res.json(await approvals.queue(req.user!, approvalQuerySchema.parse(req.query)));
});

approvalsRouter.post('/bulk-approve', async (req, res) => {
  res.json(await approvals.bulkApprove(req.user!, bulkSchema.parse(req.body).ids));
});

approvalsRouter.get('/:id', async (req, res) => {
  const detail = await leaves.getDetail(req.user!, req.params.id);
  res.json({ ...detail, request: await approvals.withInsights(detail.request, req.user!) });
});

approvalsRouter.post('/:id/actions', async (req, res) => {
  const input = actionSchema.parse(req.body);
  res.json(await approvals.act(req.user!, req.params.id, input));
});
