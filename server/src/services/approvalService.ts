import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { ACTIVE_STATUSES, OPEN_STATUSES, canOverride, transition } from '../domain/workflow.js';
import type { ActionInput, ApprovalQuery } from '../domain/schemas.js';
import { AppError } from '../domain/errors.js';
import { parseDay } from '../domain/dates.js';
import type { CurrentUser } from '../auth/user.js';
import { getBalances } from './balanceService.js';
import { actsFor } from './delegationService.js';
import { coverageFor } from './coverageService.js';
import { record } from './auditService.js';
import { applyTransition, assertBalance, getVisible } from './leaveService.js';
import * as notify from '../mail/notifications.js';
import { withEmployeeLock } from './lockService.js';
import { withProgress } from './progressService.js';

const ACTION_TO_AUDIT = { APPROVE: 'APPROVED', REJECT: 'REJECTED', REQUEST_INFO: 'INFO_REQUESTED' } as const;
const SORTS = {
  urgent: { fromDate: 1, _id: 1 },
  start: { fromDate: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  waiting: { stageSince: 1, _id: 1 },
} as const;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const waitingOn = (ids: string[]) => ({
  $or: [
    { managerId: { $in: ids }, status: 'PENDING_MANAGER' },
    { hodId: { $in: ids }, status: 'PENDING_HOD' },
    { hodId: { $in: ids }, status: 'PENDING_MANAGER', escalatedAt: { $ne: null } },
  ],
});

/** One page of requests for this approver: what needs their decision, or everything they can see. */
export async function queue(user: CurrentUser, query: ApprovalQuery) {
  const ids = [user.id, ...(await actsFor(user.id)).map((d) => d.id)];
  const base = query.scope === 'pending' ? waitingOn(ids) : { $or: [{ managerId: { $in: ids } }, { hodId: { $in: ids } }] };
  const own = { employeeId: { $ne: user.id } };
  const filter: Record<string, unknown> = { ...base, ...own };
  if (query.q) filter.employeeName = new RegExp(escapeRegex(query.q), 'i');
  if (query.type) filter.leaveType = query.type;
  if (query.team) filter.department = query.team;
  // Dates match any leave that touches the chosen period.
  if (query.from) filter.toDate = { $gte: parseDay(query.from) };
  if (query.to) filter.fromDate = { $lte: parseDay(query.to) };
  if (query.status) filter.$and = [{ status: { $in: query.status === 'OPEN' ? OPEN_STATUSES : query.status.split(',') } }];

  const sort = SORTS[query.sort ?? (query.scope === 'pending' ? 'urgent' : 'newest')];
  const [requests, total, teams, waiting] = await Promise.all([
    LeaveRequest.find(filter).sort(sort).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    LeaveRequest.countDocuments(filter),
    LeaveRequest.distinct('department', { ...base, ...own }),
    LeaveRequest.countDocuments({ ...waitingOn(ids), ...own }),
  ]);
  const items = await Promise.all((await withProgress(requests as unknown as LeaveRequestDoc[])).map((r) => withInsights(r, user)));
  return { items, total, page: query.page, pageSize: query.pageSize, teams: teams.filter(Boolean).sort(), waiting };
}

/**
 * The "insight" an approver needs to decide well:
 * - balance after approval
 * - teammates (same manager) already off on overlapping dates
 */
export async function withInsights<T extends LeaveRequestDoc>(request: T, user: CurrentUser) {
  const covering = await actsFor(user.id);
  const ids = [user.id, ...covering.map((d) => d.id)];
  const [coverage, balances, clashes] = await Promise.all([
    coverageFor(request),
    getBalances(request.employeeId, new Date(request.fromDate).getUTCFullYear(), undefined, new Date(request.fromDate)),
    LeaveRequest.find({
      _id: { $ne: request._id },
      managerId: request.managerId,
      employeeId: { $ne: request.employeeId },
      status: { $in: ACTIVE_STATUSES },
      fromDate: { $lte: request.toDate },
      toDate: { $gte: request.fromDate },
    })
      .select('employeeName fromDate toDate status')
      .lean(),
  ]);
  const balance = balances.find((b) => b.code === request.leaveType);
  const after = balance?.available ?? null; // pending already includes this request
  const holder = request.status === 'PENDING_MANAGER' ? request.managerId : request.status === 'PENDING_HOD' ? request.hodId : '';
  const myTurn = request.employeeId !== user.id && ids.includes(holder);
  return {
    ...request,
    insights: { balance: balance ?? null, balanceAfterApproval: after, teamClashes: clashes, coverage },
    myTurn,
    /** Set when this person decides in someone else's place. */
    onBehalfOf: myTurn && holder !== user.id ? covering.find((d) => d.id === holder)?.name ?? null : null,
    canOverride: canOverride(request as never, user.id),
    /** Nothing to read or weigh up: short, no document, nobody else off, enough balance. */
    quickApprove: myTurn && request.status === 'PENDING_MANAGER' && !request.requiresHod
      && request.documentIds.length === 0 && clashes.length === 0 && coverage.level === 'LOW' && (after === null || after >= 0),
  };
}

export async function act(user: CurrentUser, id: string, input: ActionInput) {
  const { employeeId } = await getVisible(user, id);
  // Decisions for the same employee run one at a time, so two can't both pass the balance check.
  return withEmployeeLock(employeeId, () => actUnlocked(user, id, input));
}

async function actUnlocked(user: CurrentUser, id: string, input: ActionInput) {
  const request = await getVisible(user, id);
  if (request.employeeId === user.id) throw new AppError('SELF_APPROVAL', 403, 'You cannot approve or reject your own leave.');
  const holder = request.status === 'PENDING_HOD' ? request.hodId : request.managerId;
  const delegator = holder === user.id ? undefined : (await actsFor(user.id)).find((d) => d.id === holder);
  const next = transition(request as never, input.action, delegator ?? user, input.comment, undefined, input.override);
  if (next.status === 'APPROVED') await assertBalance(request);

  const override = user.id !== holder && !delegator;
  const updated = await applyTransition(request, next, { lastComment: input.comment });
  await record(user, {
    requestId: request._id,
    action: next.status === 'PENDING_HOD' ? 'APPROVED_BY_MANAGER' : ACTION_TO_AUDIT[input.action],
    fromStatus: request.status,
    toStatus: next.status,
    comment: input.comment,
    meta: override ? { override: true } : delegator ? { onBehalfOf: delegator.name } : {},
  });
  await notify.leaveDecided(updated as unknown as LeaveRequestDoc, user.name, input.comment);
  return updated;
}

/** Approve several simple requests at once. Each one is checked again here; anything that needs a look is skipped. */
export async function bulkApprove(user: CurrentUser, ids: string[]) {
  const results: { id: string; ok: boolean; employeeName?: string; message?: string }[] = [];
  for (const id of ids) {
    let employeeName: string | undefined;
    try {
      const request = await getVisible(user, id);
      employeeName = request.employeeName;
      if (!(await withInsights(request, user)).quickApprove) throw new AppError('NEEDS_REVIEW', 409, 'Open this one to review it before deciding.');
      await act(user, id, { action: 'APPROVE', comment: '', override: false });
      results.push({ id, ok: true, employeeName });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ id, ok: false, employeeName, message: err.message });
    }
  }
  return { results };
}
