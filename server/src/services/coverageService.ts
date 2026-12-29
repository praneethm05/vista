import { z } from 'zod';
import { User } from '../models/User.js';
import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { Department } from '../models/Department.js';
import { Blackout } from '../models/Blackout.js';
import { AppError } from '../domain/errors.js';
import { ACTIVE_STATUSES } from '../domain/workflow.js';
import { addDays, breakdown, calendarDays, formatDay, isWeekend, orgToday, parseDay } from '../domain/dates.js';
import type { CurrentUser } from '../auth/user.js';
import { can } from '../domain/permissions.js';
import { holidayMap } from './holidayService.js';
import { visiblePeople } from './peopleService.js';
import { record } from './auditService.js';

type Off = { employeeId: string; fromDate: Date; toDate: Date };
const offOn = (day: Date, leaves: Off[]) => new Set(leaves.filter((l) => l.fromDate <= day && l.toDate >= day).map((l) => l.employeeId));
const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * What approving this request does to the team, in one sentence, with a better week if there is one.
 * Team = everyone with the same manager. Leave that is still being decided counts as off.
 */
export async function coverageFor(r: LeaveRequestDoc) {
  const [team, dept] = await Promise.all([
    User.find({ managerId: r.managerId, active: { $ne: false } }).select('clerkId location').lean(),
    Department.findOne({ name: r.department }).lean(),
  ]);
  const size = Math.max(team.length, 1);
  const from = new Date(r.fromDate), to = new Date(r.toDate);
  const ids = team.map((t) => t.clerkId);
  const others = (await LeaveRequest.find({
    _id: { $ne: r._id }, employeeId: { $in: ids.filter((id) => id !== r.employeeId) }, status: { $in: ACTIVE_STATUSES },
    fromDate: { $lte: addDays(to, 21) }, toDate: { $gte: addDays(from, -21) },
  }).select('employeeId fromDate toDate').lean()) as Off[];
  const own = (await LeaveRequest.find({ _id: { $ne: r._id }, employeeId: r.employeeId, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: addDays(from, -21) } }).select('employeeId fromDate toDate').lean()) as Off[];
  const holidays = await holidayMap(addDays(from, -21), addDays(to, 21), team.find((t) => t.clerkId === r.employeeId)?.location);

  const worst = (start: Date, end: Date) => {
    let top = { off: 0, day: start };
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (isWeekend(d) || holidays.has(formatDay(d))) continue;
      const off = offOn(d, others).size + 1;
      if (off > top.off) top = { off, day: d };
    }
    return top;
  };
  const now = worst(from, to);
  const need = dept?.minPresent ?? 0;
  // The department's rule is about the whole department, so count all of it on the worst day.
  const deptPeople = need ? await User.find({ department: r.department, active: { $ne: false } }).select('clerkId').lean() : [];
  const deptOff = need ? await LeaveRequest.distinct('employeeId', { _id: { $ne: r._id }, employeeId: { $in: deptPeople.map((p) => p.clerkId) }, status: { $in: ACTIVE_STATUSES }, fromDate: { $lte: now.day }, toDate: { $gte: now.day } }) : [];
  const present = deptPeople.length - new Set([...deptOff, r.employeeId]).size;
  const short = need > 0 && present < need;
  const level = short || (size > 2 && now.off / size > 0.5) ? 'HIGH' : now.off > 1 ? 'MEDIUM' : 'LOW';

  const parts = [now.off === 1 ? 'Nobody else in the team is off on these days.' : `On ${dayFmt.format(now.day)}, ${now.off} of ${size} people in the team would be off.`];
  if (short) parts.push(`${r.department} would have ${Math.max(present, 0)} people in and needs at least ${need}.`);

  let suggestion: { from: string; to: string } | null = null;
  if (level !== 'LOW') {
    const length = calendarDays(from, to) - 1;
    const wanted = breakdown(from, to, holidays).working;
    const shifts = Array.from({ length: 42 }, (_, i) => (i % 2 ? -1 : 1) * (Math.floor(i / 2) + 1)).filter((s) => Math.abs(s) <= 21);
    for (const s of shifts) {
      const a = addDays(from, s), b = addDays(a, length);
      if (a <= orgToday() || breakdown(a, b, holidays).working !== wanted || isWeekend(a) || holidays.has(formatDay(a))) continue;
      if (worst(a, b).off < now.off && worst(a, b).off === 1 && !own.some((o) => o.fromDate <= b && o.toDate >= a)) { suggestion = { from: formatDay(a), to: formatDay(b) }; break; }
    }
  }
  return { level, text: parts.join(' '), off: now.off, team: size, suggestion };
}

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use the format YYYY-MM.');
export const calendarQuerySchema = z.object({ month: monthSchema, department: z.string().max(80).optional().default(''), location: z.string().max(80).optional().default('') });
export { monthSchema };

export const monthRange = (month: string) => {
  const from = parseDay(`${month}-01`);
  return { from, to: addDays(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1)), -1) };
};

/**
 * Who is off, day by day. Employees see their own team, managers their reports, admins the company.
 * The kind of leave is shown only to the person and their approvers; to everyone else it is just "off".
 */
export async function calendar(viewer: CurrentUser, query: z.infer<typeof calendarQuerySchema>) {
  const { from, to } = monthRange(query.month);
  const everyone = can(viewer.role, 'people.manage');
  const scope = everyone ? visiblePeople(viewer)
    : { $or: [{ clerkId: viewer.id }, { managerId: viewer.role === 'MANAGER' ? viewer.id : viewer.managerId ?? '-' }] };
  const all = await User.find({ $and: [scope, { active: { $ne: false }, role: { $ne: 'SYSADMIN' } }] }).select('clerkId name department location role').sort({ department: 1, name: 1 }).lean();
  const people = all.filter((p) => (!query.department || p.department === query.department) && (!query.location || p.location === query.location));
  const [leaves, holidays, blackouts, departments] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: people.map((p) => p.clerkId) }, status: { $in: ACTIVE_STATUSES }, fromDate: { $lte: to }, toDate: { $gte: from } }).sort({ fromDate: 1 }).lean(),
    holidayMap(from, to, query.location || viewer.location),
    Blackout.find({ from: { $lte: formatDay(to) }, to: { $gte: formatDay(from) } }).lean(),
    Department.find({ minPresent: { $gt: 0 } }).lean(),
  ]);

  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = formatDay(d);
    const working = !isWeekend(d) && !holidays.has(key);
    const off = working ? offOn(d, leaves as Off[]) : new Set<string>();
    // Minimum staffing only makes sense where the viewer can see the whole department.
    const short = !working || !everyone || query.location ? [] : departments
      .map((dep) => { const members = people.filter((p) => p.department === dep.name); return { name: dep.name, present: members.filter((m) => !off.has(m.clerkId)).length, need: dep.minPresent, size: members.length }; })
      .filter((x) => x.size > 0 && x.present < x.need);
    const share = people.length ? off.size / people.length : 0;
    days.push({
      date: key, weekend: isWeekend(d), holiday: holidays.get(key) ?? null,
      blackout: blackouts.find((b) => b.from <= key && b.to >= key && (!b.department || people.some((p) => p.department === b.department)))?.name ?? null,
      off: off.size, level: !working ? null : short.length || share > 0.5 ? 'HIGH' : share > 0.25 ? 'MEDIUM' : 'LOW',
      short: short.map(({ name, present, need }) => ({ name, present, need })),
    });
  }
  return {
    month: query.month, days,
    people: people.map((p) => ({
      id: p.clerkId, name: p.name, department: p.department, location: p.location,
      leaves: leaves.filter((l) => l.employeeId === p.clerkId).map((l) => {
        const involved = [l.employeeId, l.managerId, l.hodId].includes(viewer.id);
        return { from: formatDay(l.fromDate), to: formatDay(l.toDate), halfDay: l.halfDay ?? null, approved: l.status === 'APPROVED', leaveType: involved ? l.leaveType : null, requestId: involved ? String(l._id) : null };
      }),
    })),
    departments: [...new Set(all.map((p) => p.department ?? 'Unassigned'))].sort(),
    locations: [...new Set(all.map((p) => p.location).filter(Boolean))].sort(),
  };
}

/** Best days to take around public holidays: most days off in a row for the least leave. */
export async function planner(user: CurrentUser) {
  const today = orgToday();
  const end = addDays(today, 240);
  const holidays = await holidayMap(today, end, user.location);
  const isOff = (d: Date) => isWeekend(d) || holidays.has(formatDay(d));
  const [own, team] = await Promise.all([
    LeaveRequest.find({ employeeId: user.id, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: today } }).select('fromDate toDate').lean(),
    user.managerId ? LeaveRequest.find({ managerId: user.managerId, employeeId: { $ne: user.id }, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: today } }).select('employeeId fromDate toDate').lean() : [],
  ]);
  const plans: { holiday: string; date: string; from: string; to: string; daysOff: number; leaveDays: number; apply: { from: string; to: string } | null; teamOff: number }[] = [];
  for (const [date, name] of [...holidays].sort()) {
    const h = parseDay(date);
    if (h <= addDays(today, 1) || isWeekend(h)) continue;
    let best: { from: Date; to: Date; leave: Date[]; score: number } | null = null;
    for (let back = 0; back <= 8; back++) for (let ahead = 0; ahead <= 8; ahead++) {
      const from = addDays(h, -back), to = addDays(h, ahead);
      // A real break starts and ends where work would otherwise begin.
      if (!(isOff(from) && isOff(to)) || isOff(addDays(from, -1)) || isOff(addDays(to, 1)) || from <= today) continue;
      const leave: Date[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) if (!isOff(d)) leave.push(d);
      const length = back + ahead + 1;
      // Each leave day should buy more than two days off, otherwise a normal week is just as good.
      if (leave.length > 4 || length < 3) continue;
      const score = length - leave.length * 1.9;
      if (!best || score > best.score) best = { from, to, leave, score };
    }
    if (!best || own.some((o) => o.fromDate <= best!.to && o.toDate >= best!.from)) continue;
    const { from, to, leave } = best;
    if (plans.some((p) => p.from === formatDay(from))) continue;
    plans.push({
      holiday: name, date, from: formatDay(from), to: formatDay(to), daysOff: calendarDays(from, to), leaveDays: leave.length,
      apply: leave.length ? { from: formatDay(leave[0]), to: formatDay(leave.at(-1)!) } : null,
      teamOff: new Set((team as Off[]).filter((l) => leave.some((d) => l.fromDate <= d && l.toDate >= d)).map((l) => l.employeeId)).size,
    });
  }
  return plans.slice(0, 6);
}

const dayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.');
export const blackoutSchema = z.object({ from: dayText, to: dayText, name: z.string().trim().min(2, 'Say why, e.g. Release week.').max(60), department: z.string().trim().max(60).nullable().default(null).transform((v) => v || null) })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'The last day must be on or after the first.' });

export const listBlackouts = () => Blackout.find({ to: { $gte: formatDay(orgToday()) } }).sort({ from: 1 }).lean();
export async function addBlackout(actor: CurrentUser, input: z.infer<typeof blackoutSchema>) {
  const b = await Blackout.create(input);
  await record(actor, { action: 'BLACKOUT_ADDED', meta: { target: input.name, before: {}, after: input } });
  return b.toObject();
}
export async function removeBlackout(actor: CurrentUser, id: string) {
  const gone = await Blackout.findByIdAndDelete(id).lean().catch(() => null);
  if (!gone) throw new AppError('NOT_FOUND', 404, 'Blocked dates not found.');
  await record(actor, { action: 'BLACKOUT_REMOVED', meta: { target: gone.name } });
  return { ok: true };
}
