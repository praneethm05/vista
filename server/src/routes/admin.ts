import { Router } from 'express';
import { requirePermission } from '../auth/requireAuth.js';
import { blockDemoWrites } from '../middleware/demo.js';
import { dashboard, listQuery, requestsBehind } from '../services/statsService.js';
import { getPolicy, settingsSchema, updatePolicy } from '../services/settingsService.js';
import { changeOrg, orgChangeSchema } from '../services/orgService.js';
import { cancelInvite, createInvite, inviteSchema, listOpenInvites } from '../services/inviteService.js';
import * as people from '../services/peopleService.js';
import * as hr from '../services/hrService.js';
import { addBlackout, blackoutSchema, listBlackouts, monthSchema, removeBlackout } from '../services/coverageService.js';
import { hideRealEmails, isDemoAddress } from '../domain/demo.js';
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

adminRouter.post('/settings/simulate', requirePermission('policy.manage'), async (req, res) => {
  res.json(await hr.simulatePolicy(req.user!, settingsSchema.partial().parse(req.body)));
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
adminRouter.put('/departments/:name/staffing', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await people.setStaffing(req.user!, String(req.params.name), people.staffingSchema.parse(req.body).minPresent));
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

adminRouter.get('/blackouts', async (_req, res) => {
  res.json(await listBlackouts());
});
adminRouter.post('/blackouts', manageHolidays, blockDemoWrites, async (req, res) => {
  res.status(201).json(await addBlackout(req.user!, blackoutSchema.parse(req.body)));
});
adminRouter.delete('/blackouts/:id', manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await removeBlackout(req.user!, String(req.params.id)));
});

adminRouter.post('/balances/adjust', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await hr.adjustBalances(req.user!, hr.adjustSchema.parse(req.body)));
});
/** Checking a file saves nothing, so the demo may try it. */
adminRouter.post('/org/import/check', managePeople, async (req, res) => {
  res.json(await hr.importPeople(req.user!, { ...hr.importSchema.parse(req.body), dryRun: true }));
});
adminRouter.post('/org/import', managePeople, blockDemoWrites, async (req, res) => {
  res.json(await hr.importPeople(req.user!, { ...hr.importSchema.parse(req.body), dryRun: false }));
});

const seeReports = requirePermission('reports.view');
adminRouter.get('/reports/month', seeReports, async (req, res) => {
  res.json(await hr.monthReport(req.user!, monthSchema.parse(req.query.month)));
});
adminRouter.get('/reports/month/export', seeReports, async (req, res) => {
  const month = monthSchema.parse(req.query.month);
  const file = await hr.monthReportCsv(req.user!, month);
  res.setHeader('Content-Disposition', `attachment; filename="vista-payroll-${month}.csv"`);
  res.type('text/csv').send(isDemoAddress(req.user!.email) ? hideRealEmails(file) : file);
});
adminRouter.get('/closing', seeReports, async (req, res) => {
  res.json(await hr.closing(req.user!, monthSchema.parse(req.query.month)));
});
adminRouter.post('/closing', seeReports, blockDemoWrites, async (req, res) => {
  res.json(await hr.closeMonth(req.user!, monthSchema.parse(req.body?.month)));
});

adminRouter.get('/stats/requests', requirePermission('dashboard.view'), async (req, res) => {
  res.json(await requestsBehind(req.user!, listQuery.parse(req.query)));
});
