import { LeaveRequest } from '../models/LeaveRequest.js';
import { LEAVE_TYPES, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { ACTIVE_STATUSES } from '../domain/workflow.js';
import { orgToday } from '../domain/dates.js';
import { getPolicy } from './settingsService.js';

export interface Balance {
  code: LeaveTypeCode;
  label: string;
  quota: number | null;
  used: number;
  pending: number;
  /** null when the leave type has no cap. */
  available: number | null;
}

/**
 * Balances are derived from the requests themselves (not a stored counter),
 * so they can never drift out of sync with what was actually approved.
 * Leave over New Year counts against each year for the days that fall in it.
 */
export async function getBalances(employeeId: string, year = orgToday().getUTCFullYear(), excludeRequestId?: unknown): Promise<Balance[]> {
  const requests = await LeaveRequest.find({
    employeeId,
    status: { $in: ACTIVE_STATUSES },
    fromDate: { $lt: new Date(Date.UTC(year + 1, 0, 1)) },
    toDate: { $gte: new Date(Date.UTC(year, 0, 1)) },
    ...(excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}),
  })
    .select('leaveType status workingDays yearSplit fromDate')
    .lean();

  const { quotas } = await getPolicy();
  const sum = (code: string, approved: boolean) =>
    requests
      .filter((r) => r.leaveType === code && (r.status === 'APPROVED') === approved)
      .reduce((n, r) => n + daysIn(r, year), 0);

  return LEAVE_TYPES.map((type) => {
    const quota = quotas[type.code] ?? type.quota;
    const used = sum(type.code, true);
    const pending = sum(type.code, false);
    return { code: type.code, label: type.label, quota, used, pending, available: quota === null ? null : quota - used - pending };
  });
}

function daysIn(r: { yearSplit?: { year?: number | null; days?: number | null }[] | null; workingDays: number; fromDate: Date }, year: number) {
  // Requests from before the split existed count fully in the year they start.
  if (!r.yearSplit?.length) return r.fromDate.getUTCFullYear() === year ? r.workingDays : 0;
  return r.yearSplit.find((s) => s.year === year)?.days ?? 0;
}
