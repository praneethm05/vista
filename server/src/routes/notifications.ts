import { Router } from 'express';
import * as notifications from '../services/notificationService.js';

export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res) => {
  res.json(await notifications.inbox(req.user!));
});
notificationsRouter.post('/read', async (req, res) => {
  res.json(await notifications.markRead(req.user!, notifications.readSchema.parse(req.body ?? {}).ids));
});
notificationsRouter.get('/preferences', async (req, res) => {
  res.json(await notifications.getPrefs(req.user!));
});
notificationsRouter.patch('/preferences', async (req, res) => {
  res.json(await notifications.setPrefs(req.user!, notifications.prefsSchema.parse(req.body)));
});
notificationsRouter.get('/:id/email', async (req, res) => {
  res.json(await notifications.emailPreview(req.user!, req.params.id));
});
