import { z } from 'zod';
import { User } from '../models/User.js';
import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { LeaveDocument } from '../models/Document.js';
import { BalanceAdjustment } from '../models/BalanceAdjustment.js';
import { MonthClose } from '../models/MonthClose.js';
import { AppError, notFound } from '../domain/errors.js';
import { LEAVE_TYPES, LEAVE_TYPE_CODES, getLeaveType, isLongLeave, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { OPEN_STATUSES } from '../domain/workflow.js';
import { can } from '../domain/permissions.js';
import { addDays, breakdown, formatDay, orgToday } from '../domain/dates.js';
import type { CurrentUser } from '../auth/user.js';
import { csv, record } from './auditService.js';
import { balancesFrom, getBalances, loadFacts } from './balanceService.js';
import { monthRange } from './coverageService.js';
import { createInvite, inviteSchema } from './inviteService.js';
import { holidayMap } from './holidayService.js';
import { visiblePeople } from './peopleService.js';
import { withProgress } from './progressService.js';
import { getPolicy, type Policy } from './settingsService.js';

const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// ── Reports ──────────────────────────────────────────────────────────────────

/** One row per person for payroll: paid and unpaid days in the month. No leave types, because payroll does not need to know who was ill. */
export async function monthReport(viewer: CurrentUser, month: string) {
  const { from, to } = monthRange(month);
  const people = await User.find({ ...visiblePeople(viewer), role: { $ne: 'SYSADMIN' }, $or: [{ active: { $ne: false } }, { updatedAt: { $gte: from } }] }).sort({ name: 1 }).lean();
  const ids = people.map((p) => p.clerkId);
  const year = from.getUTCFullYear();
  const [leaves, adjustments, facts, policy] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: ids }, status: 'APPROVED', fromDate: { $lte: to }, toDate: { $gte: from } }).lean(),
    BalanceAdjustment.find({ userId: { $in: ids }, kind: 'ENCASHMENT', createdAt: { $gte: from, $lt: addDays(to, 1) } }).lean(),
    loadFacts(ids, year), getPolicy(),
  ]);
  const rows = await Promise.all(people.map(async (p) => {
    const holidays = await holidayMap(from, to, p.location);
    let paid = 0, unpaid = 0;
    for (const l of leaves.filter((x) => x.employeeId === p.clerkId)) {
      const days = l.halfDay ? 0.5 : breakdown(l.fromDate < from ? from : l.fromDate, l.toDate > to ? to : l.toDate, holidays).working;
      if (getLeaveType(l.leaveType as LeaveTypeCode).unpaid) unpaid += days; else paid += days;
    }
    const workingDays = breakdown(from, to, holidays).working;
    return {
      id: p.clerkId, code: p.employeeCode, name: p.name, department: p.department, location: p.location, active: p.active !== false,
      workingDays, paid, unpaid, payable: workingDays - unpaid,
      encashed: -adjustments.filter((a) => a.userId === p.clerkId).reduce((s, a) => s + a.days, 0),
      earnedLeft: balancesFrom(facts.get(p.clerkId)!, policy, year).find((b) => b.code === 'ANNUAL')!.available,
    };
  }));
  return { month, rows, totals: { paid: rows.reduce((s, r) => s + r.paid, 0), unpaid: rows.reduce((s, r) => s + r.unpaid, 0), encashed: rows.reduce((s, r) => s + r.encashed, 0) } };
}

export async function monthReportCsv(viewer: CurrentUser, month: string) {
  const { rows } = await monthReport(viewer, month);
  await record(viewer, { action: 'REPORT_EXPORTED', meta: { target: `Payroll ${month}` } });
  return csv([
    ['Employee ID', 'Name', 'Department', 'Location', 'Month', 'Working days', 'Paid leave', 'Unpaid leave', 'Payable days', 'Encashed days', 'Earned leave left'],
    ...rows.map((r) => [r.code, r.name, r.department ?? '', r.location ?? '', month, r.workingDays, r.paid, r.unpaid, r.payable, r.encashed, r.earnedLeft ?? ''].map(String)),
  ]);
}

// ── Month closing ────────────────────────────────────────────────────────────

/** Everything HR should look at before payroll runs, each with who it concerns and where to fix it. */
export async function closing(viewer: CurrentUser, month: string) {
  const { from, to } = monthRange(month);
  const today = orgToday();
  const people = await User.find({ ...visiblePeople(viewer), active: { $ne: false }, role: { $ne: 'SYSADMIN' } }).lean();
  const ids = people.map((p) => p.clerkId);
  const nameOf = (id: string) => people.find((p) => p.clerkId === id)?.name ?? '';
  const year = Math.min(from.getUTCFullYear(), today.getUTCFullYear());
  const [open, unpaid, docs, facts, policy, recentLeave, closed] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: ids }, status: { $in: OPEN_STATUSES }, fromDate: { $lte: to } }).lean(),
    LeaveRequest.find({ employeeId: { $in: ids }, status: 'APPROVED', leaveType: 'UNPAID', fromDate: { $lte: to }, toDate: { $gte: from } }).lean(),
    LeaveRequest.find({ employeeId: { $in: ids }, status: 'APPROVED', fromDate: { $lte: to }, toDate: { $gte: from }, 'documentIds.0': { $exists: true } }).select('employeeId documentIds').lean(),
    loadFacts(ids, year), getPolicy(),
    LeaveRequest.distinct('employeeId', { employeeId: { $in: ids }, status: 'APPROVED', leaveType: { $in: ['ANNUAL', 'CASUAL'] }, toDate: { $gte: addDays(today, -120) } }),
    MonthClose.findById(month).lean(),
  ]);
  const unverified = new Set((await LeaveDocument.find({ _id: { $in: docs.flatMap((d) => d.documentIds) }, verifiedAt: null }).select('_id').lean()).map((d) => String(d._id)));
  const late = (await withProgress(open as unknown as LeaveRequestDoc[])).filter((r) => r.progress.sla === 'LATE');
  const balances = people.map((p) => ({ p, b: balancesFrom(facts.get(p.clerkId)!, policy, year) }));
  const fmt = (r: { fromDate: Date; toDate: Date }) => (+r.fromDate === +r.toDate ? formatDay(r.fromDate) : `${formatDay(r.fromDate)} to ${formatDay(r.toDate)}`);
  const person = (id: string, note: string) => ({ personId: id, name: nameOf(id), note });

  const checks = [
    { key: 'undecided', title: 'Leave in this month still waiting for a decision', why: 'Payroll cannot tell yet whether these days are paid.', must: true, items: open.map((r) => person(r.employeeId, fmt(r))) },
    { key: 'negative', title: 'Balances below zero', why: 'More days were taken than the person has. Add a correction or record the extra days as unpaid.', must: true, items: balances.flatMap(({ p, b }) => b.filter((x) => x.available !== null && x.available < 0).map((x) => person(p.clerkId, `${x.label}: ${x.available}`))) },
    { key: 'documents', title: 'Documents nobody has checked', why: 'The leave was approved, but no approver marked the document as checked.', must: false, items: docs.filter((d) => d.documentIds.some((x) => unverified.has(String(x)))).map((d) => person(d.employeeId, 'Document to check')) },
    { key: 'unpaid', title: 'Unpaid leave to deduct', why: 'These days are in the payroll export as unpaid.', must: false, items: unpaid.map((r) => person(r.employeeId, fmt(r))) },
    { key: 'compoff', title: 'Comp-off not taken yet', why: 'Remind people to use the days they earned.', must: false, items: balances.flatMap(({ p, b }) => b.filter((x) => x.code === 'COMPOFF' && x.available! > 0).map((x) => person(p.clerkId, n(x.available!, 'day')))) },
    { key: 'late', title: 'Approvers past their deadline', why: 'People are waiting longer than the policy allows.', must: false, items: [...new Set(late.map((r) => r.progress.next?.id ?? ''))].filter(Boolean).map((id) => ({ personId: id, name: late.find((r) => r.progress.next?.id === id)!.progress.next!.name, note: n(late.filter((r) => r.progress.next?.id === id).length, 'late request') })) },
    { key: 'noteam', title: 'People without a manager', why: 'They cannot apply for leave until they have one.', must: false, items: people.filter((p) => p.role !== 'ADMIN' && !p.managerId).map((p) => person(p.clerkId, 'No manager')) },
    { key: 'rest', title: 'No planned break in four months', why: 'Only a nudge to encourage time off. It looks at earned and casual leave, never at sick leave.', must: false, items: people.filter((p) => !recentLeave.includes(p.clerkId) && p.createdAt < addDays(today, -120)).map((p) => person(p.clerkId, 'Encourage a break')) },
  ];
  return { month, ended: to < today, checks, closed: closed ? { byName: closed.byName, at: closed.createdAt, openItems: closed.openItems } : null };
}

export async function closeMonth(actor: CurrentUser, month: string) {
  const { checks, ended, closed } = await closing(actor, month);
  if (!ended) throw new AppError('MONTH_NOT_OVER', 409, 'This month is not over yet.');
  if (closed) throw new AppError('ALREADY_CLOSED', 409, `${closed.byName} already signed off this month.`);
  const blocking = checks.filter((c) => c.must && c.items.length);
  if (blocking.length) throw new AppError('OPEN_ITEMS', 409, `Finish these first: ${blocking.map((b) => b.title.toLowerCase()).join('; ')}.`);
  await MonthClose.create({ _id: month, byName: actor.name, openItems: checks.reduce((s, c) => s + c.items.length, 0) });
  await record(actor, { action: 'MONTH_CLOSED', meta: { target: month } });
  return closing(actor, month);
}

// ── Balance adjustments ──────────────────────────────────────────────────────

export const adjustSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1, 'Choose at least one person.').max(200),
  leaveType: z.enum(LEAVE_TYPE_CODES),
  year: z.coerce.number().int().min(2020).max(2100),
  days: z.coerce.number().min(-60).max(60).refine((d) => d !== 0 && Number.isInteger(d * 2), 'Use whole or half days, not zero.'),
  kind: z.enum(['COMP_OFF', 'ENCASHMENT', 'CORRECTION']),
  reason: z.string().trim().min(3, 'Give a reason; people see it in their balance.').max(200),
});

export async function adjustBalances(actor: CurrentUser, input: z.infer<typeof adjustSchema>) {
  if (input.userIds.includes(actor.id)) throw new AppError('FORBIDDEN', 403, 'You cannot adjust your own balance.');
  if (input.kind === 'ENCASHMENT' && input.days > 0) throw new AppError('VALIDATION', 400, 'Encashing takes days away, so use a minus number.', { days: 'Must be negative' });
  if (input.kind === 'COMP_OFF' && (input.leaveType !== 'COMPOFF' || input.days < 0)) throw new AppError('VALIDATION', 400, 'Comp-off adds days to the comp-off balance.', { leaveType: 'Choose comp-off' });
  if (getLeaveType(input.leaveType).quota === null) throw new AppError('VALIDATION', 400, 'This leave type has no balance to adjust.', { leaveType: 'No balance' });
  const people = await User.find({ ...visiblePeople(actor), clerkId: { $in: input.userIds } }).select('clerkId name').lean();
  if (people.length !== new Set(input.userIds).size) throw notFound('Person');
  if (input.days < 0) {
    for (const p of people) {
      const left = (await getBalances(p.clerkId, input.year)).find((b) => b.code === input.leaveType)!.available!;
      if (input.kind === 'ENCASHMENT' && left + input.days < 0) throw new AppError('INSUFFICIENT_BALANCE', 422, `${p.name} has only ${n(left, 'day')} left to encash.`);
    }
  }
  const { userIds: _ids, ...rest } = input;
  await BalanceAdjustment.insertMany(people.map((p) => ({ ...rest, userId: p.clerkId, byId: actor.id, byName: actor.name })));
  for (const p of people) await record(actor, { action: 'BALANCE_ADJUSTED', comment: input.reason, meta: { target: p.name, targetId: p.clerkId, before: {}, after: { leaveType: input.leaveType, days: input.days, kind: input.kind } } });
  return { adjusted: people.length };
}

// ── Import ───────────────────────────────────────────────────────────────────

const importRow = z.object({ name: z.string(), email: z.string(), role: z.string().optional(), managerEmail: z.string().optional(), department: z.string().optional(), jobTitle: z.string().optional() });
export const importSchema = z.object({ rows: z.array(importRow).min(1, 'The file has no rows.').max(200, 'Import at most 200 people at a time.'), dryRun: z.boolean().default(true) });
const ROLE_WORDS: Record<string, string> = { '': 'EMPLOYEE', employee: 'EMPLOYEE', manager: 'MANAGER', admin: 'ADMIN', hod: 'ADMIN' };

/** Adds many people from a spreadsheet. The dry run reports every problem first, and nothing is saved until HR confirms. */
export async function importPeople(actor: CurrentUser, input: z.infer<typeof importSchema>) {
  const results: { row: number; name: string; ok: boolean; message: string }[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of input.rows.entries()) {
    const at = { row: i + 1, name: raw.name || raw.email };
    const managerEmail = raw.managerEmail?.trim().toLowerCase();
    const manager = managerEmail ? await User.findOne({ ...visiblePeople(actor), email: managerEmail }).lean() : null;
    const parsed = inviteSchema.safeParse({
      name: raw.name, email: raw.email, jobTitle: raw.jobTitle ?? '', role: ROLE_WORDS[(raw.role ?? '').trim().toLowerCase()] ?? raw.role,
      managerId: manager?.clerkId ?? null, department: raw.department?.trim() || manager?.department || '',
    });
    try {
      if (managerEmail && !manager) throw new AppError('INVALID_MANAGER', 400, `No one in Vista has the email ${raw.managerEmail}.`);
      if (!parsed.success) throw new AppError('VALIDATION', 400, parsed.error.issues[0].message);
      if (seen.has(parsed.data.email)) throw new AppError('DUPLICATE', 400, 'This email appears twice in the file.');
      seen.add(parsed.data.email);
      await createInvite(actor, parsed.data, input.dryRun);
      results.push({ ...at, ok: true, message: input.dryRun ? 'Ready to add' : 'Added' });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ ...at, ok: false, message: err.message });
    }
  }
  return { results, ok: results.filter((r) => r.ok).length };
}

// ── Policy: in words, and what a change would do ─────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function describePolicy(p: Policy): string[] {
  const label = (c: string) => getLeaveType(c as LeaveTypeCode).label.toLowerCase();
  const carried = Object.entries(p.carryForward).filter(([, d]) => d > 0);
  return [
    `Leave of up to ${n(p.longLeaveThresholdDays, 'consecutive day')} needs one approval. Anything longer needs the manager, then the HOD, and a document. Weekends and holidays inside the dates count.`,
    `Approvers have ${n(p.approvalSlaDays, 'working day')} to decide. After that the request is escalated to the HOD, who may decide instead.`,
    'Planned leave that nobody decides before it starts expires, and the days go back to the balance.',
    p.cancelNoticeDays ? `Approved leave can be taken back until ${n(p.cancelNoticeDays, 'day')} before it starts.` : 'Approved leave can be taken back until the day it starts.',
    p.monthlyAccrual.length ? `Earned a little each month: ${p.monthlyAccrual.map(label).join(', ')}. Everything else is available from 1 January.` : 'The full yearly quota is available from 1 January. People who join mid-year get the months that are left.',
    carried.length ? `Unused days move into the next year: ${carried.map(([c, d]) => `up to ${n(d, 'day')} of ${label(c)}`).join(', ')}. They lapse at the end of ${MONTHS[p.carryExpiryMonth - 1]}.` : 'Unused days do not move into the next year.',
    p.autoApproveMaxDays ? `Earned and casual leave of up to ${n(p.autoApproveMaxDays, 'day')} is approved automatically when nobody else in the team is off. Sick, wellness, parental and bereavement leave always goes to a person.` : 'Every request is decided by a person.',
  ];
}

/** Compares today's policy with a proposed one, on real balances and the last 90 days of requests. Saves nothing. */
export async function simulatePolicy(viewer: CurrentUser, change: Partial<Policy>) {
  const before = await getPolicy();
  const after: Policy = { ...before, ...change, quotas: { ...before.quotas, ...change.quotas }, carryForward: { ...before.carryForward, ...change.carryForward } };
  const people = await User.find({ ...visiblePeople(viewer), active: { $ne: false }, role: { $ne: 'SYSADMIN' } }).select('clerkId name').sort({ name: 1 }).lean();
  const year = orgToday().getUTCFullYear();
  const facts = await loadFacts(people.map((p) => p.clerkId), year);

  const types = LEAVE_TYPES.map((t) => {
    const rows = people.map((p) => {
      const get = (policy: Policy) => balancesFrom(facts.get(p.clerkId)!, policy, year).find((b) => b.code === t.code)!.available;
      return { id: p.clerkId, name: p.name, before: get(before), after: get(after) };
    }).filter((r) => r.before !== r.after);
    return { code: t.code, label: t.label, changed: rows.length, belowZero: rows.filter((r) => (r.after ?? 0) < 0 && (r.before ?? 0) >= 0) };
  }).filter((t) => t.changed);

  const recent = await LeaveRequest.find({ employeeId: { $in: people.map((p) => p.clerkId) }, createdAt: { $gte: addDays(orgToday(), -90) }, $expr: { $ne: ['$managerId', '$hodId'] } }).select('calendarDays').lean();
  const twoStep = (p: Policy) => recent.filter((r) => isLongLeave(r.calendarDays, p.longLeaveThresholdDays)).length;
  return { types, route: { requests: recent.length, before: twoStep(before), after: twoStep(after) }, words: describePolicy(after) };
}

// ── Person profile ───────────────────────────────────────────────────────────

/**
 * What a click on a name shows. Colleagues get contact details and whether the person is in;
 * balances and history are for the person, their approvers and HR.
 */
export async function profile(viewer: CurrentUser, id: string) {
  const p = await User.findOne({ clerkId: id }).lean();
  if (!p) throw notFound('Person');
  const approver = [p.managerId, p.hodId].includes(viewer.id);
  const hr = can(viewer.role, 'people.manage') && !!(await User.exists({ $and: [{ clerkId: id }, visiblePeople(viewer)] }));
  const colleague = !!viewer.managerId && (p.managerId === viewer.managerId || [viewer.managerId, viewer.hodId].includes(id));
  if (id !== viewer.id && !approver && !hr && !colleague) throw notFound('Person');
  const full = id === viewer.id || approver || hr;

  const today = orgToday();
  const [leads, reports, upcoming, history, balances] = await Promise.all([
    User.find({ clerkId: { $in: [p.managerId, p.hodId].filter((x): x is string => !!x) } }).select('clerkId name role').lean(),
    User.find({ managerId: id, active: { $ne: false } }).select('clerkId name').sort({ name: 1 }).lean(),
    LeaveRequest.find({ employeeId: id, status: 'APPROVED', toDate: { $gte: today } }).select('fromDate toDate').sort({ fromDate: 1 }).limit(3).lean(),
    full ? LeaveRequest.find({ employeeId: id }).select('leaveType fromDate toDate workingDays status managerId hodId employeeId').sort({ fromDate: -1 }).limit(8).lean() : [],
    full ? getBalances(id) : [],
  ]);
  const lead = (x?: string | null) => { const u = leads.find((l) => l.clerkId === x); return u ? { id: u.clerkId, name: u.name, role: u.role } : null; };
  return {
    id: p.clerkId, name: p.name, role: p.role, jobTitle: p.jobTitle, department: p.department, location: p.location, employeeCode: p.employeeCode, active: p.active !== false,
    email: p.email, phone: full ? p.phone : '', joinedOn: full ? p.joinedOn ?? null : null,
    manager: lead(p.managerId), hod: p.hodId !== p.managerId ? lead(p.hodId) : null,
    reports: reports.map((r) => ({ id: r.clerkId, name: r.name })),
    offNow: upcoming.some((l) => l.fromDate <= today), upcoming: upcoming.map((l) => ({ from: formatDay(l.fromDate), to: formatDay(l.toDate) })),
    full, canAdjust: hr && id !== viewer.id,
    // Sensitive types are named only to the people who decide on them.
    history: history.map((h) => {
      const involved = [h.employeeId, h.managerId, h.hodId].includes(viewer.id);
      return { _id: String(h._id), label: involved || !getLeaveType(h.leaveType as LeaveTypeCode).protected ? getLeaveType(h.leaveType as LeaveTypeCode).label : 'Leave', from: formatDay(h.fromDate), to: formatDay(h.toDate), workingDays: h.workingDays, status: h.status, canOpen: involved };
    }),
    balances: balances.filter((b) => b.quota !== null && (b.total || b.used) && (viewer.id === id || approver || !getLeaveType(b.code).protected)),
  };
}
