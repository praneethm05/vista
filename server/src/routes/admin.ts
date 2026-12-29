import { Router } from 'express';
import { requirePermission } from '../auth/requireAuth.js';
import { blockDemoWrites } from '../middleware/demo.js';
import { dashboard } from '../services/statsService.js';
import { getPolicy, settingsSchema, updatePolicy } from '../services/settingsService.js';
import { changeOrg, orgChangeSchema } from '../services/orgService.js';
import { cancelInvite, createInvite, inviteSchema, listOpenInvites } from '../services/inviteService.js';
import * as people from '../services/peopleService.js';
import { addHoliday, editHoliday, holidaySchema, removeHoliday } from '../services/holidayService.js';

export const adminRouter = Router();

adminRouter.get('/stats', requirePermission('dashboard.view'), async (req, res) => {
  res.json(await dashboard(req.user!));
});

adminRouter.get('/settings', async (_req, res) => {
  res.json(await getPolicy());
});
adminRouter.put('/settings', requirePermission('policy.manage'), blockDemoWrites, async (req, res) => {
  res.json(await updatePolicy(req.user!, settingsSchema.parse(req.body)));
});

const managePeople = requirePermission('people.manage');
adminRouter.get('/people', managePeople, async (req, res) => {
  res.json(await people.listPeople(req.user!, people.peopleQuerySchema.parse(req.query)));
});
adminRouter.patch('/org/:id', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await changeOrg(req.user!, String(req.params.id), orgChangeSchema.parse(req.body)));
});
adminRouter.get('/org/invites', managePeople, async (req, res) => {
  res.json(await listOpenInvites(req.user!));
});
adminRouter.post('/org/invites', managePeople, blockDemoWrites, async (req, res) => {
  res.status(201).json(await createInvite(req.user!, inviteSchema.parse(req.body)));
});
adminRouter.delete('/org/invites/:id', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await cancelInvite(req.user!, String(req.params.id)));
});

adminRouter.get('/departments', managePeople, async (req, res) => {
  res.json(await people.listDepartments(req.user!));
});
adminRouter.post('/departments', managePeople, blockDemoWrites, async (req, res) => {
  res.status(201).json(await people.addDepartment(req.user!, people.departmentSchema.parse(req.body).name));
});
adminRouter.patch('/departments/:name', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await people.renameDepartment(req.user!, String(req.params.name), people.departmentSchema.parse(req.body).name));
});
adminRouter.delete('/departments/:name', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await people.removeDepartment(req.user!, String(req.params.name)));
});

const manageHolidays = requirePermission('holidays.manage');
adminRouter.post('/holidays', manageHolidays, blockDemoWrites, async (req, res) => {
  res.status(201).json(await addHoliday(req.user!, holidaySchema.parse(req.body)));
});
adminRouter.put('/holidays/:id', manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await editHoliday(req.user!, String(req.params.id), holidaySchema.parse(req.body)));
});
adminRouter.delete('/holidays/:id', manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await removeHoliday(req.user!, String(req.params.id)));
});
