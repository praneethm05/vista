import { Router } from 'express';
import { z } from 'zod';
import { LEAVE_TYPES } from '../domain/leaveTypes.js';
import { PERMISSIONS, permissionsOf } from '../domain/permissions.js';
import { demoWritesAllowed, hideRealEmails, isDemoAddress } from '../domain/demo.js';
import { auditQuerySchema } from '../domain/schemas.js';
import { ORG_TIME_ZONE, orgToday } from '../domain/dates.js';
import { getPolicy } from '../services/settingsService.js';
import { requirePermission } from '../auth/requireAuth.js';
import { getBalances } from '../services/balanceService.js';
import { exportCsv, search } from '../services/auditService.js';
import { holidaysOf } from '../services/holidayService.js';
import { upcomingHolidays } from '../services/upcomingHolidays.js';

export const metaRouter = Router();
const yearSchema = z.coerce.number().int().min(2020).max(2100);

metaRouter.get('/me', async (req, res) => {
  const user = req.user!;
  const demo = isDemoAddress(user.email);
  const [balances, holidays] = await Promise.all([getBalances(user.id), upcomingHolidays(user, orgToday())]);
  res.json({ ...user, balances, holidays, year: orgToday().getUTCFullYear(), permissions: permissionsOf(user.role), demo, readOnly: demo && !demoWritesAllowed() });
});

metaRouter.get('/balances', async (req, res) => {
  res.json(await getBalances(req.user!.id, yearSchema.parse(req.query.year)));
});

metaRouter.get('/leave-types', async (_req, res) => {
  const policy = await getPolicy();
  res.json({
    types: LEAVE_TYPES.map((t) => ({ ...t, quota: policy.quotas[t.code] ?? t.quota })),
    longLeaveThresholdDays: policy.longLeaveThresholdDays,
    cancelNoticeDays: policy.cancelNoticeDays,
    approvalSlaDays: policy.approvalSlaDays,
    timeZone: ORG_TIME_ZONE,
  });
});

/** Everyone can read the calendar; editing it is in routes/admin.ts. */
metaRouter.get('/holidays', async (req, res) => {
  const year = req.query.year ? yearSchema.parse(req.query.year) : orgToday().getUTCFullYear();
  const rows = await holidaysOf(year);
  res.json(req.query.mine ? rows.filter((h) => !h.location || h.location === req.user!.location) : rows);
});

metaRouter.get('/permissions', requirePermission('people.manage'), (_req, res) => {
  res.json(Object.entries(PERMISSIONS).map(([key, p]) => ({ key, ...p })));
});

metaRouter.get('/audit', requirePermission('audit.view'), async (req, res) => {
  res.json(await search(req.user!, auditQuerySchema.parse(req.query)));
});

metaRouter.get('/audit/export', requirePermission('audit.view'), async (req, res) => {
  const csv = await exportCsv(req.user!, auditQuerySchema.parse(req.query));
  res.setHeader('Content-Disposition', 'attachment; filename="vista-audit-log.csv"');
  res.type('text/csv').send(isDemoAddress(req.user!.email) ? hideRealEmails(csv) : csv);
});
