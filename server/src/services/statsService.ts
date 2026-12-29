import { LeaveRequest } from '../models/LeaveRequest.js';
import { User } from '../models/User.js';
import { AuditLog } from '../models/AuditLog.js';
import { z } from 'zod';
import { OPEN_STATUSES } from '../domain/workflow.js';
import { LEAVE_TYPES, getLeaveType, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { visiblePeople } from './peopleService.js';
import { upcomingHolidays } from './upcomingHolidays.js';
import { addDays, formatDay, orgToday, parseDay } from '../domain/dates.js';
import { isDemoAddress } from '../domain/demo.js';
import type { CurrentUser } from '../auth/user.js';

/**
 * Dashboard numbers for whoever is looking:
 * manager → their direct reports, admin (HOD) / sysadmin → the whole organisation.
 */
const scopeOf = (user: CurrentUser) => (user.role === 'MANAGER' ? { managerId: user.id } : {});
const peopleIn = async (user: CurrentUser) => (await User.find({ active: { $ne: false }, ...(user.role === 'MANAGER' ? { managerId: user.id } : { role: { $in: ['EMPLOYEE', 'MANAGER', 'ADMIN'] }, ...visiblePeople(user) }) }).select('clerkId').lean()).map((p) => p.clerkId);

/** The kind of leave, unless it is sensitive and this person is not one of its approvers. */
const shownType = (user: CurrentUser, r: { leaveType: string; managerId: string; hodId: string }) =>
  [r.managerId, r.hodId].includes(user.id) || !getLeaveType(r.leaveType as LeaveTypeCode).protected ? r.leaveType : null;

export const listQuery = z.object({
  status: z.string().max(100).optional().default(''), type: z.string().max(20).optional().default(''),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  page: z.coerce.number().int().min(1).catch(1),
});

/** The requests behind a dashboard number. Same people, same dates, so the list always matches the number. */
export async function requestsBehind(user: CurrentUser, query: z.infer<typeof listQuery>) {
  const pageSize = 25;
  const filter: Record<string, unknown> = { ...scopeOf(user), employeeId: { $in: await peopleIn(user) } };
  if (query.status) filter.status = { $in: query.status === 'OPEN' ? OPEN_STATUSES : query.status.split(',') };
  if (query.type) filter.leaveType = query.type;
  if (query.from || query.to) filter.fromDate = { ...(query.from ? { $gte: parseDay(query.from) } : {}), ...(query.to ? { $lte: parseDay(query.to) } : {}) };
  // Asking for one sensitive type would name the people who took it, so only their approvers get those rows.
  const sensitive = LEAVE_TYPES.find((t) => t.code === query.type)?.protected;
  const shown = sensitive ? { $and: [filter, { $or: [{ managerId: user.id }, { hodId: user.id }] }] } : filter;
  const [rows, total, all] = await Promise.all([
    LeaveRequest.find(shown).sort({ fromDate: -1, _id: -1 }).skip((query.page - 1) * pageSize).limit(pageSize).lean(),
    LeaveRequest.countDocuments(shown), LeaveRequest.countDocuments(filter),
  ]);
  return {
    total, hidden: all - total, page: query.page, pageSize,
    items: rows.map((r) => ({
      _id: String(r._id), employeeId: r.employeeId, employeeName: r.employeeName, department: r.department, leaveType: shownType(user, r),
      fromDate: r.fromDate, toDate: r.toDate, workingDays: r.workingDays, status: r.status, canOpen: [r.managerId, r.hodId].includes(user.id),
    })),
  };
}

export async function dashboard(user: CurrentUser) {
  const scope = scopeOf(user);
  const people = await User.find({ active: { $ne: false }, ...(user.role === 'MANAGER' ? { managerId: user.id } : { role: { $in: ['EMPLOYEE', 'MANAGER', 'ADMIN'] }, ...visiblePeople(user) }) })
    .select('clerkId name email role department')
    .sort({ name: 1 })
    .lean();
  const ids = people.map((p) => p.clerkId);

  const today = orgToday();
  const in7 = addDays(today, 7);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const yearStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  const base = { ...scope, employeeId: { $in: ids } };

  const [pending, approvedThisMonth, byType, byStatus, current, upcoming] = await Promise.all([
    LeaveRequest.countDocuments({ ...base, status: { $in: ['PENDING_MANAGER', 'PENDING_HOD', 'INFO_REQUESTED'] } }),
    LeaveRequest.countDocuments({ ...base, status: 'APPROVED', fromDate: { $gte: monthStart, $lt: nextMonth } }),
    LeaveRequest.aggregate([
      { $match: { ...base, status: 'APPROVED', fromDate: { $gte: yearStart } } },
      { $group: { _id: '$leaveType', days: { $sum: '$workingDays' }, requests: { $sum: 1 } } },
    ]),
    LeaveRequest.aggregate([{ $match: { ...base, fromDate: { $gte: yearStart } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    LeaveRequest.find({ ...base, status: 'APPROVED', fromDate: { $lte: today }, toDate: { $gte: today } }).select('employeeId leaveType toDate managerId hodId').lean(),
    LeaveRequest.find({ ...base, status: { $in: ['APPROVED', 'PENDING_MANAGER', 'PENDING_HOD'] }, fromDate: { $gt: today, $lte: in7 } })
      .select('employeeId employeeName leaveType fromDate toDate status managerId hodId').sort({ fromDate: 1 }).lean(),
  ]);

  const onLeave = new Map(current.map((r) => [r.employeeId, r]));
  const roster = people.map((p) => {
    const away = onLeave.get(p.clerkId);
    return {
      id: p.clerkId, name: p.name, email: p.email, role: p.role, department: p.department,
      status: away ? 'ON_LEAVE' : 'WORKING',
      leaveType: away ? shownType(user, away) : null,
      backOn: away ? addDays(new Date(away.toDate), 1).toISOString().slice(0, 10) : null,
    };
  });

  const approvers = user.role === 'MANAGER' ? [] : await approverActivity(yearStart, user);

  return {
    approvers,
    scope: user.role === 'MANAGER' ? 'team' : 'organisation',
    headcount: people.length,
    onLeaveToday: onLeave.size,
    pending,
    approvedThisMonth,
    yearStart: formatDay(yearStart),
    today: formatDay(today),
    monthStart: formatDay(monthStart),
    monthEnd: formatDay(addDays(nextMonth, -1)),
    holidays: await upcomingHolidays(user, today),
    byType: LEAVE_TYPES.map((t) => {
      const row = byType.find((b) => b._id === t.code);
      return { code: t.code, label: t.label, days: row?.days ?? 0, requests: row?.requests ?? 0 };
    }),
    byStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
    roster,
    upcoming: upcoming.map((u) => ({ _id: String(u._id), employeeId: u.employeeId, employeeName: u.employeeName, fromDate: u.fromDate, toDate: u.toDate, status: u.status, leaveType: shownType(user, u), canOpen: [u.managerId, u.hodId].includes(user.id) })),
  };
}

const DECISIONS = { APPROVED_BY_MANAGER: 'approved', APPROVED: 'approved', REJECTED: 'rejected', INFO_REQUESTED: 'askedInfo' } as const;

/**
 * Who decides, how often and how fast. Built from the audit log: for every decision we measure
 * the time since the previous event on that request (submitted, or the employee's reply).
 */
const WORKFLOW_EVENTS = [...Object.keys(DECISIONS), 'SUBMITTED', 'EDITED', 'INFO_PROVIDED'];

async function approverActivity(since: Date, viewer: CurrentUser) {
  const logs = await AuditLog.find({ requestId: { $ne: null }, action: { $in: WORKFLOW_EVENTS }, at: { $gte: since } })
    .select('requestId actorId actorName actorRole action at')
    .sort({ requestId: 1, at: 1 })
    .lean();
  const stats = new Map<string, { id: string; name: string; role: string; approved: number; rejected: number; askedInfo: number; totalMs: number; decisions: number }>();
  let lastRequest = '';
  let lastAt = 0;
  for (const log of logs) {
    const rid = String(log.requestId);
    if (rid !== lastRequest) { lastRequest = rid; lastAt = 0; }
    const kind = DECISIONS[log.action as keyof typeof DECISIONS];
    const at = new Date(log.at).getTime();
    if (kind) {
      const row = stats.get(log.actorId) ?? { id: log.actorId, name: log.actorName, role: log.actorRole, approved: 0, rejected: 0, askedInfo: 0, totalMs: 0, decisions: 0 };
      row[kind] += 1;
      if (lastAt) { row.totalMs += at - lastAt; row.decisions += 1; }
      stats.set(log.actorId, row);
    }
    lastAt = at;
  }
  const emails = new Map((await User.find({ ...visiblePeople(viewer), clerkId: { $in: [...stats.keys()] } }).select('clerkId email role').lean()).map((u) => [u.clerkId, u]));
  return [...stats.values()]
    .filter((r) => emails.has(r.id) || !isDemoAddress(viewer.email))
    .map((r) => {
      const total = r.approved + r.rejected;
      return {
        id: r.id, name: r.name, role: emails.get(r.id)?.role ?? r.role, email: emails.get(r.id)?.email ?? '',
        approved: r.approved, rejected: r.rejected, askedInfo: r.askedInfo,
        approvalRate: total ? Math.round((r.approved / total) * 100) : null,
        avgResponseHours: r.decisions ? Math.round((r.totalMs / r.decisions / 3_600_000) * 10) / 10 : null,
      };
    })
    .sort((a, b) => b.approved + b.rejected + b.askedInfo - (a.approved + a.rejected + a.askedInfo));
}
