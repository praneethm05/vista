import { Types } from 'mongoose';
import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { AppError, notFound } from '../domain/errors.js';
import { Blackout } from '../models/Blackout.js';
import { User } from '../models/User.js';
import { z } from 'zod';
import { actsFor } from './delegationService.js';
import { coverageFor } from './coverageService.js';
import { addDays, breakdown, calendarDays, formatDay, halved, isWeekend, orgToday, parseDay } from '../domain/dates.js';
import { getLeaveType, isLongLeave, needsDocument, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { ACTIVE_STATUSES, label, transition, type Status, type Stage } from '../domain/workflow.js';
import type { CreateLeaveInput, PreviewInput, RespondInput } from '../domain/schemas.js';
import type { CurrentUser } from '../auth/user.js';
import { getBalances } from './balanceService.js';
import { SYSTEM, record, timeline } from './auditService.js';
import { assertOwned, linkToRequest, listMeta } from './documentService.js';
import { withEmployeeLock } from './lockService.js';
import { getPolicy } from './settingsService.js';
import { holidayMap, optionalHolidays } from './holidayService.js';
import { resolveApprovers } from './approverService.js';
import { REMINDER_GAP_MS, withProgress } from './progressService.js';
import * as notify from '../mail/notifications.js';

const dayFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const rangeText = (from: Date, to: Date) => (+from === +to ? dayFmt.format(from) : `${dayFmt.format(from)} to ${dayFmt.format(to)}`);

/**
 * Everything the rules say about a set of dates. The Apply form shows this while you type and
 * submit/edit enforce the very same result, so the screen and the server cannot disagree.
 */
export async function assess(user: CurrentUser, input: Pick<PreviewInput, 'leaveType' | 'fromDate' | 'toDate' | 'halfDay'>, editing?: LeaveRequestDoc) {
  const type = getLeaveType(input.leaveType);
  const from = parseDay(input.fromDate);
  const to = parseDay(input.toDate);
  const policy = await getPolicy();
  const problems: AppError[] = [];
  const problem = (...args: ConstructorParameters<typeof AppError>) => problems.push(new AppError(...args));

  if (to < from) throw new AppError('VALIDATION', 400, 'The end date must be on or after the start date.', { toDate: 'Before the start date' });
  if (calendarDays(from, to) > 365) throw new AppError('TOO_LONG', 400, 'A single request can be at most one year long.', { toDate: 'Too long' });

  const full = breakdown(from, to, await holidayMap(from, to, user.location));
  const days = input.halfDay ? halved(full) : full;

  // An edit may keep a start date that was fine when the request was first sent.
  const keepsStart = editing && +new Date(editing.fromDate) === +from;
  if (!keepsStart && from < addDays(orgToday(), -type.backdateDays)) {
    const hint = type.backdateDays ? ` ${type.label} can start at most ${type.backdateDays} days ago.` : '';
    problem('DATE_IN_PAST', 400, `The start date is in the past.${hint}`, { fromDate: 'Too far in the past' });
  }
  if (days.working === 0) {
    const why = !days.holidays.length ? 'fall on a weekend' : days.weekend ? 'are all weekends and holidays' : days.holidays.length === 1 ? `fall on a holiday (${days.holidays[0].name})` : 'are all holidays';
    problem('NO_WORKING_DAYS', 422, `These dates ${why}, so no leave is needed.`);
  }

  if (type.code === 'RESTRICTED') {
    const choices = await optionalHolidays(orgToday(), addDays(orgToday(), 365), user.location);
    if (days.calendar > 1 || !choices.some((c) => c.date === input.fromDate)) {
      const list = choices.filter((c) => c.date >= formatDay(orgToday()) && !isWeekend(parseDay(c.date))).slice(0, 4).map((c) => `${c.name} (${dayFmt.format(parseDay(c.date))})`).join(', ');
      problem('NOT_RESTRICTED_HOLIDAY', 422, `Choose one restricted holiday from the calendar${list ? `: ${list}` : ''}.`);
    }
  }
  if (!type.protected && !type.backdateDays) {
    const blocked = await Blackout.findOne({ from: { $lte: input.toDate }, to: { $gte: input.fromDate }, department: { $in: [null, user.department] } }).lean();
    if (blocked) problem('BLACKOUT', 422, `Planned leave is not possible from ${rangeText(parseDay(blocked.from), parseDay(blocked.to))}: ${blocked.name}. Please choose other dates or talk to your manager.`);
  }

  const overlapping = await LeaveRequest.find({
    employeeId: user.id,
    status: { $in: ACTIVE_STATUSES },
    fromDate: { $lte: to },
    toDate: { $gte: from },
    ...(editing ? { _id: { $ne: editing._id } } : {}),
  }).select('fromDate toDate status leaveType halfDay').sort({ fromDate: 1 }).lean();
  // A free morning and a free afternoon on the same day fit together.
  const conflicts = overlapping.filter((c) => !(input.halfDay && c.halfDay && c.halfDay !== input.halfDay));
  if (conflicts.length) {
    const list = conflicts.map((c) => `${rangeText(c.fromDate, c.toDate)} (${label(c.status as Status)})`).join(', ');
    problem('OVERLAP', 409, `You already have leave that overlaps these dates: ${list}.`, { fromDate: 'Overlaps other leave' });
  }

  const balances = [];
  for (const { year, days: needed } of days.byYear) {
    const b = (await getBalances(user.id, year, editing?._id, year === to.getUTCFullYear() ? to : undefined)).find((x) => x.code === input.leaveType)!;
    balances.push({ year, needed, available: b.available, after: b.available === null ? null : b.available - needed });
    if (b.available !== null && needed > b.available) {
      problem('INSUFFICIENT_BALANCE', 422, `Not enough ${b.label.toLowerCase()} for ${year}: you need ${count(needed, 'working day')} but have ${Math.max(b.available, 0)} left.`);
    }
  }

  const approvers = await resolveApprovers(user).catch((err) => { if (!(err instanceof AppError)) throw err; problems.push(err); return null; });
  const long = isLongLeave(days.calendar, policy.longLeaveThresholdDays);
  const limit = policy.longLeaveThresholdDays;
  const daysOff = days.weekend + days.holidays.length;
  const span = `${count(days.calendar, 'consecutive day')}${days.calendar > 1 && daysOff ? ` (weekends and holidays count towards this)` : ''}`;
  const requiresHod = !!approvers && long && approvers.managerId !== approvers.hodId;
  const documentNeeded = needsDocument(type, days.calendar, limit);

  return {
    days,
    conflicts,
    balances,
    approvers,
    requiresHod,
    routeReason: requiresHod ? `This spans ${span}, more than the limit of ${limit}, so the HOD approves after your manager.`
      : long ? `This spans ${span}, but you have a single approver, so one approval is enough.`
      : `This spans ${span}, within the limit of ${limit}, so one approval is enough.`,
    documentNeeded,
    documentReason: !documentNeeded ? null : type.documentAlways ? `${type.label} needs a supporting document.` : `Leave longer than ${limit} consecutive days needs a supporting document.`,
    problems,
  };
}

/** What the Apply form shows next to the dates. Never changes anything. */
export async function preview(user: CurrentUser, input: PreviewInput) {
  const editing = input.requestId ? await getOwn(user, input.requestId) : undefined;
  const { approvers, problems, ...a } = await assess(user, input, editing);
  const route = approvers
    ? (await withProgress([{ ...approvers, requiresHod: a.requiresHod, status: 'PENDING_MANAGER' } as LeaveRequestDoc]))[0].progress.approvers
    : [];
  return { ...a, route, problems: problems.map((p) => ({ code: p.code, message: p.message })) };
}

async function validated(user: CurrentUser, input: CreateLeaveInput, editing?: LeaveRequestDoc) {
  const a = await assess(user, input, editing);
  const noTeam = a.problems.find((p) => p.code === 'NO_TEAM' || p.code === 'NO_APPROVER');
  if (noTeam) throw noTeam;
  if (a.problems[0] && a.problems[0].status === 400) throw a.problems[0];
  if (a.days.working > 0 && a.documentNeeded && input.documentIds.length === 0) {
    throw new AppError('DOCUMENT_REQUIRED', 422, a.documentReason!, { documentIds: 'Required' });
  }
  await assertOwned(user, input.documentIds);
  if (a.problems[0]) throw a.problems[0];
  return {
    ...a.approvers!,
    leaveType: input.leaveType,
    fromDate: parseDay(input.fromDate),
    toDate: parseDay(input.toDate),
    calendarDays: a.days.calendar,
    workingDays: a.days.working,
    yearSplit: a.days.byYear,
    holidays: a.days.holidays,
    halfDay: a.days.working === 0.5 ? input.halfDay : null,
    reason: input.reason,
    documentIds: input.documentIds,
    requiresHod: a.requiresHod,
  };
}

/** The checks plus the insert run as one unit, so a double-click can't create two requests for the same dates. */
export function submit(user: CurrentUser, input: CreateLeaveInput) {
  return withEmployeeLock(user.id, async () => {
    const fields = await validated(user, input);
    const request = await LeaveRequest.create({
      ...fields,
      employeeId: user.id,
      employeeName: user.name,
      employeeEmail: user.email,
      department: user.department,
      status: 'PENDING_MANAGER',
      stage: 'MANAGER',
    });
    await linkToRequest(input.documentIds, request._id);
    await record(user, { requestId: request._id, action: 'SUBMITTED', toStatus: 'PENDING_MANAGER', comment: input.reason });
    const saved = request.toObject() as unknown as LeaveRequestDoc;
    if (await isLowRisk(saved)) {
      const approved = await applyTransition(saved, { status: 'APPROVED', stage: 'MANAGER' });
      await record(SYSTEM, { requestId: saved._id, action: 'APPROVED', fromStatus: 'PENDING_MANAGER', toStatus: 'APPROVED', meta: { auto: true } });
      await notify.autoApproved(approved as unknown as LeaveRequestDoc);
      return approved;
    }
    await notify.leaveSubmitted(saved);
    return saved;
  });
}

/**
 * Only short, ordinary leave with nobody else away and enough balance may skip a person,
 * and only when the system admin switched this on. Everything else is an exception for a human.
 */
async function isLowRisk(r: LeaveRequestDoc) {
  const { autoApproveMaxDays } = await getPolicy();
  if (!autoApproveMaxDays || !['ANNUAL', 'CASUAL'].includes(r.leaveType) || r.workingDays > autoApproveMaxDays || r.requiresHod || r.documentIds.length) return false;
  return (await coverageFor(r)).level === 'LOW';
}

const editable = (r: LeaveRequestDoc) => ({
  leaveType: r.leaveType,
  dates: rangeText(new Date(r.fromDate), new Date(r.toDate)),
  workingDays: r.workingDays,
  halfDay: r.halfDay ?? null,
  approval: r.requiresHod ? 'Manager and HOD' : 'Manager only',
  reason: r.reason,
  documents: r.documentIds.length,
});

/** Editing re-runs every rule and starts approval again, because what was approved so far has changed. */
export function edit(user: CurrentUser, id: string, input: CreateLeaveInput) {
  return withEmployeeLock(user.id, async () => {
    const request = await getOwn(user, id);
    const next = transition(request as never, 'EDIT', user);
    const fields = await validated(user, input, request);
    const updated = await applyTransition(request, next, { ...fields, lastComment: '', escalatedAt: null, lastReminderAt: null, stageSince: new Date() });
    await linkToRequest(input.documentIds, request._id);
    await record(user, {
      requestId: request._id, action: 'EDITED', fromStatus: request.status, toStatus: next.status,
      meta: { before: editable(request), after: editable(updated as unknown as LeaveRequestDoc) },
    });
    await notify.leaveSubmitted(updated as unknown as LeaveRequestDoc, true);
    return updated;
  });
}

/** Final check when approving: the quota may have been lowered since this was submitted. */
export async function assertBalance(request: LeaveRequestDoc) {
  const split = request.yearSplit?.length ? request.yearSplit : [{ year: new Date(request.fromDate).getUTCFullYear(), days: request.workingDays }];
  for (const { year, days } of split) {
    const balance = (await getBalances(request.employeeId, year!, request._id, year === new Date(request.toDate).getUTCFullYear() ? new Date(request.toDate) : undefined)).find((b) => b.code === (request.leaveType as LeaveTypeCode));
    if (!balance || balance.available === null || days! <= balance.available /* approving a comp-off or unpaid day follows the same rule */) continue;
    throw new AppError('INSUFFICIENT_BALANCE', 422, `${request.employeeName} does not have enough ${balance.label.toLowerCase()} for ${year}: this needs ${count(days!, 'working day')} and ${Math.max(balance.available, 0)} are left.`);
  }
}

export async function listMine(user: CurrentUser, status?: string) {
  const filter: Record<string, unknown> = { employeeId: user.id };
  if (status) filter.status = { $in: status.split(',') };
  return withProgress((await LeaveRequest.find(filter).sort({ createdAt: -1 }).lean()) as unknown as LeaveRequestDoc[]);
}

/** Owner, manager or HOD can read a request. Anyone else gets 404 (no information leak). */
export async function getVisible(user: CurrentUser, id: string): Promise<LeaveRequestDoc> {
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const request = await LeaveRequest.findById(id).lean();
  if (!request) throw notFound();
  if (![request.employeeId, request.managerId, request.hodId].includes(user.id)) {
    // Someone deciding in an approver's place sees what that approver would see.
    const covering = (await actsFor(user.id)).some((d) => d.id === request.managerId || d.id === request.hodId);
    if (!covering) throw notFound();
  }
  return request as unknown as LeaveRequestDoc;
}

async function getOwn(user: CurrentUser, id: string) {
  const request = await getVisible(user, id);
  if (request.employeeId !== user.id) throw notFound();
  return request;
}

export async function getDetail(user: CurrentUser, id: string) {
  const request = await getVisible(user, id);
  const [history, documents, [decorated]] = await Promise.all([
    timeline(request._id), listMeta(request.documentIds as Types.ObjectId[]), withProgress([request]),
  ]);
  return { request: decorated, timeline: history, documents };
}

/**
 * Optimistic locking: only update if nobody changed the request since we read it.
 * Two approvers clicking at once → exactly one wins, the other gets 409.
 */
export async function applyTransition(
  request: LeaveRequestDoc,
  next: { status: Status; stage: Stage },
  extra: Record<string, unknown> = {},
) {
  const reachedSomeoneNew = next.status !== request.status && next.status.startsWith('PENDING');
  const updated = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, version: request.version, status: request.status },
    {
      $set: { status: next.status, stage: next.stage, ...(reachedSomeoneNew ? { stageSince: new Date(), escalatedAt: null, lastReminderAt: null } : {}), ...extra },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    throw new AppError('STALE', 409, 'Someone else just updated this request. Please refresh to see the latest status.');
  }
  return updated;
}

export function cancel(user: CurrentUser, id: string) {
  return withEmployeeLock(user.id, async () => {
    const request = await getVisible(user, id);
    const { cancelNoticeDays } = await getPolicy();
    const daysUntilStart = calendarDays(orgToday(), new Date(request.fromDate)) - 1;
    const next = transition(request as never, 'CANCEL', user, undefined, { daysUntilStart, noticeDays: cancelNoticeDays });
    const updated = await applyTransition(request, next);
    const wasApproved = request.status === 'APPROVED';
    await record(user, { requestId: request._id, action: wasApproved ? 'WITHDRAWN' : 'CANCELLED', fromStatus: request.status, toStatus: next.status });
    if (wasApproved) await notify.leaveWithdrawn(updated as unknown as LeaveRequestDoc);
    return updated;
  });
}

export async function respond(user: CurrentUser, id: string, input: RespondInput) {
  const request = await getVisible(user, id);
  const next = transition(request as never, 'RESPOND', user);
  await assertOwned(user, input.documentIds);
  const allDocs = [...request.documentIds.map(String), ...input.documentIds];
  const updated = await applyTransition(request, next, { documentIds: allDocs });
  await linkToRequest(input.documentIds, request._id);
  await record(user, {
    requestId: request._id,
    action: 'INFO_PROVIDED',
    fromStatus: request.status,
    toStatus: next.status,
    comment: input.comment,
    meta: { documentIds: input.documentIds },
  });
  await notify.infoProvided(updated as unknown as LeaveRequestDoc, input.comment);
  return updated;
}

export const handoverSchema = z.object({
  coverId: z.string().min(1, 'Choose who covers for you.'),
  items: z.array(z.object({ text: z.string().trim().min(1).max(200), done: z.boolean().default(false) })).max(20, 'Keep it to 20 items.'),
});

/** People who could cover: the same team, or the manager. */
export async function coverOptions(user: CurrentUser) {
  if (!user.managerId && user.role === 'EMPLOYEE') return [];
  const people = await User.find({ clerkId: { $ne: user.id }, active: { $ne: false }, $or: [{ managerId: user.managerId ?? '-' }, { clerkId: user.managerId }, { managerId: user.id }] }).select('clerkId name').sort({ name: 1 }).lean();
  return people.map((p) => ({ id: p.clerkId, name: p.name }));
}

export async function saveHandover(user: CurrentUser, id: string, input: z.infer<typeof handoverSchema>) {
  const request = await getOwn(user, id);
  if (!ACTIVE_STATUSES.includes(request.status as Status)) throw new AppError('NOT_ACTIVE', 409, 'This leave is not going ahead, so there is nothing to hand over.');
  const cover = (await coverOptions(user)).find((c) => c.id === input.coverId);
  if (!cover) throw new AppError('INVALID_COVER', 400, 'Choose someone from your team.', { coverId: 'Not in your team' });
  const handover = { coverId: cover.id, coverName: cover.name, items: input.items };
  const isNew = request.handover?.coverId !== cover.id;
  await LeaveRequest.updateOne({ _id: request._id }, { $set: { handover } });
  if (isNew) {
    await record(user, { requestId: request._id, action: 'HANDOVER_SAVED' });
    await notify.covering(cover.id, request, input.items.map((i) => i.text));
  }
  return handover;
}

/** A nudge to whoever has the request now, at most once a day. The database enforces the limit. */
export async function remind(user: CurrentUser, id: string) {
  const request = await getOwn(user, id);
  if (!['PENDING_MANAGER', 'PENDING_HOD'].includes(request.status)) {
    throw new AppError('NOT_WAITING', 409, 'Nobody needs to decide this request right now.');
  }
  const updated = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, status: request.status, $or: [{ lastReminderAt: null }, { lastReminderAt: { $lte: new Date(Date.now() - REMINDER_GAP_MS) } }] },
    { $set: { lastReminderAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw new AppError('REMINDED_RECENTLY', 429, 'You already sent a reminder in the last 24 hours. You can send another one tomorrow.');
  await record(user, { requestId: request._id, action: 'REMINDER_SENT' });
  await notify.reminder(updated as unknown as LeaveRequestDoc);
  return (await withProgress([updated as unknown as LeaveRequestDoc]))[0];
}
