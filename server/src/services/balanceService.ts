import { LeaveRequest } from '../models/LeaveRequest.js';
import { BalanceAdjustment } from '../models/BalanceAdjustment.js';
import { User } from '../models/User.js';
import { LEAVE_TYPES, getLeaveType, type LeaveType, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { ACTIVE_STATUSES } from '../domain/workflow.js';
import { addDays, formatDay, orgToday } from '../domain/dates.js';
import { getPolicy, type Policy } from './settingsService.js';

export interface Balance {
  code: LeaveTypeCode;
  label: string;
  /** Yearly entitlement; null = no cap. */
  quota: number | null;
  /** Everything credited so far: entitlement earned + carried in - lapsed + adjustments. */
  total: number | null;
  used: number;
  pending: number;
  /** null when the leave type has no cap. */
  available: number | null;
}

type RequestFact = { _id: unknown; employeeId: string; leaveType: string; status: string; workingDays: number; yearSplit?: { year?: number | null; days?: number | null }[] | null; fromDate: Date; toDate: Date };
type AdjustmentFact = { userId: string; leaveType: string; year: number; days: number; kind: string; reason: string; byName: string; createdAt: Date };
export interface Facts { requests: RequestFact[]; adjustments: AdjustmentFact[]; joinedOn: string | null; since: string | null }

const half = (n: number) => Math.round(n * 2) / 2;
const jan1 = (year: number) => new Date(Date.UTC(year, 0, 1));

/** Loads what balances are calculated from, for many people at once. */
export async function loadFacts(ids: string[], year: number, excludeRequestId?: unknown): Promise<Map<string, Facts>> {
  const [requests, adjustments, users] = await Promise.all([
    LeaveRequest.find({
      employeeId: { $in: ids }, status: { $in: ACTIVE_STATUSES }, fromDate: { $lt: jan1(year + 1) }, toDate: { $gte: jan1(year - 1) },
      ...(excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}),
    }).select('employeeId leaveType status workingDays yearSplit fromDate toDate').lean(),
    BalanceAdjustment.find({ userId: { $in: ids }, year: { $in: [year - 1, year] } }).sort({ createdAt: 1 }).lean(),
    User.find({ clerkId: { $in: ids } }).select('clerkId joinedOn createdAt').lean(),
  ]);
  return new Map(ids.map((id) => {
    const u = users.find((x) => x.clerkId === id);
    return [id, {
      requests: (requests as unknown as RequestFact[]).filter((r) => r.employeeId === id),
      adjustments: (adjustments as unknown as AdjustmentFact[]).filter((a) => a.userId === id),
      joinedOn: u?.joinedOn ?? null,
      since: u?.joinedOn ?? (u?.createdAt ? formatDay(u.createdAt) : null),
    }];
  }));
}

/**
 * Balances are derived from the requests themselves (not a stored counter),
 * so they can never drift out of sync with what was actually approved.
 * Leave over New Year counts against each year for the days that fall in it.
 */
export async function getBalances(employeeId: string, year = orgToday().getUTCFullYear(), excludeRequestId?: unknown, asOf?: Date): Promise<Balance[]> {
  const [facts, policy] = await Promise.all([loadFacts([employeeId], year, excludeRequestId), getPolicy()]);
  return balancesFrom(facts.get(employeeId)!, policy, year, asOf);
}

export const balancesFrom = (facts: Facts, policy: Policy, year: number, asOf?: Date) => LEAVE_TYPES.map((t) => compute(facts, t, policy, year, asOf));

export function daysIn(r: Pick<RequestFact, 'yearSplit' | 'workingDays' | 'fromDate'>, year: number) {
  // Requests from before the split existed count fully in the year they start.
  if (!r.yearSplit?.length) return r.fromDate.getUTCFullYear() === year ? r.workingDays : 0;
  return r.yearSplit.find((s) => s.year === year)?.days ?? 0;
}

/** Today for the current year; the last day of a past year; the first day of a future one. */
function defaultAsOf(year: number) {
  const today = orgToday();
  return today.getUTCFullYear() === year ? today : today.getUTCFullYear() > year ? addDays(jan1(year + 1), -1) : jan1(year);
}

/** Entitlement credits in a year up to a date. Joining mid-year earns only the months that are left. */
function credits(type: LeaveType, policy: Policy, year: number, asOf: Date, joinedOn: string | null) {
  const quota = policy.quotas[type.code] ?? type.quota ?? 0;
  const joinYear = joinedOn ? Number(joinedOn.slice(0, 4)) : 0;
  if (joinYear > year) return [];
  const first = joinYear === year ? Number(joinedOn!.slice(5, 7)) - 1 : 0;
  if (!policy.monthlyAccrual.includes(type.code)) {
    return [{ date: first ? new Date(Date.UTC(year, first, 1)) : jan1(year), days: half((quota * (12 - first)) / 12), label: first ? 'Entitlement for the rest of the year (pro-rata)' : 'Yearly entitlement' }];
  }
  const list = [];
  let given = 0;
  for (let m = first; m < 12; m++) {
    const date = new Date(Date.UTC(year, m, 1));
    if (date > asOf) break;
    const total = half((quota * (m - first + 1)) / 12); // rounding the total, not each month, so nothing is lost
    if (total > given) list.push({ date, days: total - given, label: 'Earned this month' });
    given = total;
  }
  return list;
}

const sum = (xs: { days: number }[]) => xs.reduce((n, x) => n + x.days, 0);

function parts(facts: Facts, type: LeaveType, policy: Policy, year: number, asOf: Date) {
  const requests = facts.requests.filter((r) => r.leaveType === type.code);
  const adjustments = facts.adjustments.filter((a) => a.leaveType === type.code && a.year === year);
  const earned = credits(type, policy, year, asOf, facts.joinedOn);

  // Carry-forward: last year's own unused days, up to the cap. Carried days are not carried a second time.
  const cap = policy.carryForward[type.code] ?? 0;
  let carried = 0;
  if (cap > 0 && facts.since && Number(facts.since.slice(0, 4)) < year) {
    const last = year - 1;
    const unused = sum(credits(type, policy, last, addDays(jan1(year), -1), facts.joinedOn))
      + sum(facts.adjustments.filter((a) => a.leaveType === type.code && a.year === last))
      - requests.reduce((n, r) => n + daysIn(r, last), 0);
    carried = Math.min(cap, Math.max(0, unused));
  }
  const lapseDate = new Date(Date.UTC(year, policy.carryExpiryMonth, 1)); // first day they are gone
  const usedInTime = requests.filter((r) => r.fromDate < lapseDate).reduce((n, r) => n + daysIn(r, year), 0);
  const atRisk = Math.max(0, carried - usedInTime);
  const lapsed = asOf >= lapseDate ? atRisk : 0;
  return { requests, adjustments, earned, carried, lapseDate, atRisk, lapsed };
}

function compute(facts: Facts, type: LeaveType, policy: Policy, year: number, asOf = defaultAsOf(year)): Balance {
  const p = parts(facts, type, policy, year, asOf);
  const quota = type.quota === null ? null : (policy.quotas[type.code] ?? type.quota);
  const days = (approved: boolean) => p.requests.filter((r) => (r.status === 'APPROVED') === approved).reduce((n, r) => n + daysIn(r, year), 0);
  const used = days(true), pending = days(false);
  const total = quota === null ? null : sum(p.earned) + p.carried - p.lapsed + sum(p.adjustments);
  return { code: type.code, label: type.label, quota, total, used, pending, available: total === null ? null : total - used - pending };
}

export interface LedgerEntry { date: string; label: string; detail: string; days: number; kind: 'CREDIT' | 'USED' | 'RESERVED' | 'LAPSED' | 'ADJUSTMENT'; requestId?: string; left: number | null }

const KIND_LABEL: Record<string, string> = { COMP_OFF: 'Comp-off earned', ENCASHMENT: 'Encashed', CORRECTION: 'Correction by HR' };
const dayFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const n = (d: number, word = 'day') => `${d} ${word}${d === 1 ? '' : 's'}`;

/** Every line behind a balance, plus what happens next, in words. */
export async function ledger(employeeId: string, code: LeaveTypeCode, year: number) {
  const type = getLeaveType(code);
  const [all, policy] = await Promise.all([loadFacts([employeeId], year), getPolicy()]);
  const facts = all.get(employeeId)!;
  const asOf = defaultAsOf(year);
  const p = parts(facts, type, policy, year, asOf);
  const balance = compute(facts, type, policy, year, asOf);
  const capped = balance.quota !== null;

  const lines: Omit<LedgerEntry, 'left'>[] = [];
  if (capped) {
    for (const c of p.earned) if (c.days) lines.push({ date: formatDay(c.date), label: c.label, detail: '', days: c.days, kind: 'CREDIT' });
    if (p.carried) lines.push({ date: `${year}-01-01`, label: `Carried over from ${year - 1}`, detail: `At most ${n(policy.carryForward[code])}`, days: p.carried, kind: 'CREDIT' });
    if (p.lapsed) lines.push({ date: formatDay(p.lapseDate), label: 'Carried days lapsed', detail: 'Not used in time', days: -p.lapsed, kind: 'LAPSED' });
  }
  for (const a of p.adjustments) lines.push({ date: formatDay(orgToday(new Date(a.createdAt))), label: KIND_LABEL[a.kind], detail: `${a.reason} · ${a.byName}`, days: a.days, kind: 'ADJUSTMENT' });
  for (const r of p.requests) {
    const days = daysIn(r, year);
    if (days) lines.push({ date: formatDay(r.fromDate), label: r.status === 'APPROVED' ? 'Leave' : 'Reserved for a request in progress', detail: '', days: -days, kind: r.status === 'APPROVED' ? 'USED' : 'RESERVED', requestId: String(r._id) });
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || b.days - a.days);
  let left = 0;
  const entries: LedgerEntry[] = lines.map((l) => ({ ...l, left: capped ? (left += l.days) : null }));

  const next: string[] = [];
  if (capped && policy.monthlyAccrual.includes(code) && asOf.getUTCMonth() < 11) {
    const date = new Date(Date.UTC(year, asOf.getUTCMonth() + 1, 1));
    const gain = sum(credits(type, policy, year, date, facts.joinedOn)) - sum(p.earned);
    if (gain > 0) next.push(`You earn ${n(gain)} on ${dayFmt.format(date)}.`);
  }
  if (p.atRisk && !p.lapsed) next.push(`${n(p.atRisk)} carried over from ${year - 1} will lapse after ${dayFmt.format(addDays(p.lapseDate, -1))}, so use them first.`);
  if (capped && balance.available! > 0 && balance.quota! > 0) {
    const cap = policy.carryForward[code] ?? 0;
    next.push(cap ? `At the end of ${year}, up to ${n(cap)} move into ${year + 1}; the rest lapse.` : `Days left at the end of ${year} do not move into ${year + 1}.`);
  }
  if (code === 'COMPOFF' && !balance.total) next.push('HR adds comp-off here after you work on a holiday or weekend.');
  return { balance, year, entries, next };
}
