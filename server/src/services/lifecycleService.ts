import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { AppError } from '../domain/errors.js';
import { LEAVE_TYPES } from '../domain/leaveTypes.js';
import { OPEN_STATUSES } from '../domain/workflow.js';
import { orgToday } from '../domain/dates.js';
import { applyTransition } from './leaveService.js';
import { SYSTEM, record } from './auditService.js';
import { withProgress } from './progressService.js';
import * as notify from '../mail/notifications.js';

/**
 * What happens to requests nobody decides (runs once a day):
 *  1. The start date has passed and the leave type cannot be backdated → EXPIRED, the days go back to the balance.
 *     Sick, wellness and bereavement leave are often applied for afterwards, so those stay open.
 *  2. The manager is past the decision deadline → escalated: the HOD is told and may decide instead (an override).
 */
export async function sweepOverdue(now = new Date()) {
  await LeaveRequest.updateMany({ stageSince: null }, [{ $set: { stageSince: '$updatedAt' } }], { updatePipeline: true }); // requests from before waiting time was tracked

  const plannedOnly = LEAVE_TYPES.filter((t) => t.backdateDays === 0).map((t) => t.code);
  const missed = await LeaveRequest.find({ status: { $in: OPEN_STATUSES }, leaveType: { $in: plannedOnly }, fromDate: { $lt: orgToday(now) } }).lean();
  let expired = 0;
  for (const r of missed as unknown as LeaveRequestDoc[]) {
    try {
      const updated = await applyTransition(r, { status: 'EXPIRED', stage: r.stage });
      await record(SYSTEM, { requestId: r._id, action: 'EXPIRED', fromStatus: r.status, toStatus: 'EXPIRED' });
      await notify.expired(updated as unknown as LeaveRequestDoc);
      expired++;
    } catch (err) {
      if (!(err instanceof AppError)) throw err; // decided a moment ago: nothing to do
    }
  }

  const withManager = (await LeaveRequest.find({ status: 'PENDING_MANAGER', escalatedAt: null, $expr: { $ne: ['$managerId', '$hodId'] } }).lean()) as unknown as LeaveRequestDoc[];
  let escalated = 0;
  for (const r of (await withProgress(withManager)).filter((x) => x.progress.sla === 'LATE')) {
    const updated = await LeaveRequest.findOneAndUpdate({ _id: r._id, version: r.version, status: 'PENDING_MANAGER' }, { $set: { escalatedAt: now }, $inc: { version: 1 } }, { returnDocument: 'after' }).lean();
    if (!updated) continue;
    await record(SYSTEM, { requestId: r._id, action: 'ESCALATED', fromStatus: r.status, toStatus: r.status });
    await notify.escalated(updated as unknown as LeaveRequestDoc);
    escalated++;
  }
  return { expired, escalated };
}

/** The morning summary for everyone who has something to decide. */
export async function sendDigests() {
  const today = orgToday();
  const open = (await LeaveRequest.find({ status: { $in: ['PENDING_MANAGER', 'PENDING_HOD'] } }).lean()) as unknown as LeaveRequestDoc[];
  const waiting = await withProgress(open);
  const approvers = [...new Set(waiting.map((r) => r.progress.next!.id))];
  for (const id of approvers) {
    const mine = waiting.filter((r) => r.progress.next!.id === id);
    const off = await LeaveRequest.distinct('employeeName', { managerId: id, status: 'APPROVED', fromDate: { $lte: today }, toDate: { $gte: today } });
    await notify.digest(id, mine.length, mine.filter((r) => r.progress.sla === 'LATE').length, off);
  }
  return approvers.length;
}
