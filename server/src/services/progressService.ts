import type { LeaveRequestDoc } from '../models/LeaveRequest.js';
import { User } from '../models/User.js';
import { addDays, addWorkingDays, calendarDays, formatDay, orgToday } from '../domain/dates.js';
import { upcomingHolidayMap } from './holidayService.js';
import { getPolicy } from './settingsService.js';

export const REMINDER_GAP_MS = 24 * 3_600_000;
export type Sla = 'ON_TRACK' | 'DUE_TODAY' | 'LATE';

/** Where a request is, who has it, since when, and by when they should decide. */
export async function withProgress<T extends LeaveRequestDoc>(requests: T[]) {
  const ids = [...new Set(requests.flatMap((r) => [r.managerId, r.hodId]))];
  const [people, { approvalSlaDays }] = await Promise.all([
    User.find({ clerkId: { $in: ids } }).select('clerkId name role').lean(),
    getPolicy(),
  ]);
  const person = (id: string) => {
    const p = people.find((x) => x.clerkId === id);
    return { id, name: p?.name ?? 'Approver', role: (p?.role as string) ?? 'MANAGER' };
  };
  const today = orgToday();
  const oldest = requests.reduce((d, r) => (since(r) < d ? since(r) : d), today);
  const holidays = await upcomingHolidayMap(orgToday(oldest));

  return requests.map((r) => {
    const approvers = r.requiresHod ? [person(r.managerId), person(r.hodId)] : [person(r.managerId)];
    const pending = r.status === 'PENDING_MANAGER' || r.status === 'PENDING_HOD';
    const started = orgToday(since(r));
    const expected = addWorkingDays(started, approvalSlaDays, holidays);
    const nudged = r.lastReminderAt ? new Date(r.lastReminderAt).getTime() + REMINDER_GAP_MS : 0;
    return {
      ...r,
      progress: {
        approvers,
        /** Whose turn it is; null once decided. */
        next: r.status === 'PENDING_MANAGER' ? person(r.managerId) : r.status === 'PENDING_HOD' ? person(r.hodId)
          : r.status === 'INFO_REQUESTED' ? { id: r.employeeId, name: r.employeeName, role: 'EMPLOYEE' } : null,
        daysWaiting: pending ? calendarDays(started, today) - 1 : 0,
        expectedBy: pending ? formatDay(expected) : null,
        sla: !pending ? null : ((expected < today ? 'LATE' : expected.getTime() === today.getTime() ? 'DUE_TODAY' : 'ON_TRACK') as Sla),
        escalated: pending && !!r.escalatedAt,
        remindAgainAt: pending && nudged > Date.now() ? new Date(nudged).toISOString() : null,
      },
    };
  });
}

function since(r: LeaveRequestDoc): Date {
  return new Date(r.stageSince ?? r.updatedAt ?? r.createdAt ?? addDays(orgToday(), 0));
}
