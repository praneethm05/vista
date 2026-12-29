import { z } from 'zod';
import { User } from '../models/User.js';
import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { AppError, notFound } from '../domain/errors.js';
import { forgetUser } from '../auth/requireAuth.js';
import type { CurrentUser } from '../auth/user.js';
import { record } from './auditService.js';
import { applyTransition } from './leaveService.js';
import { can } from '../domain/permissions.js';
import { OPEN_STATUSES } from '../domain/workflow.js';

export const orgChangeSchema = z.object({
  role: z.enum(['EMPLOYEE', 'MANAGER', 'ADMIN'], { error: 'Choose employee, manager or admin.' }).optional(),
  managerId: z.string().min(1).nullable().optional(),
  department: z.string().trim().min(1).max(60).optional(),
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.').nullable().optional(),
  active: z.boolean().optional(),
});

/**
 * System admin reshapes the org: role, reporting line, department.
 * The second-level approver (hodId) is derived: the manager's own approver, or the manager if they are an admin.
 * Requests still waiting for a manager's decision follow the person to their new manager.
 */
export async function changeOrg(actor: CurrentUser, targetId: string, input: z.infer<typeof orgChangeSchema>) {
  const target = await User.findOne({ clerkId: targetId }).lean();
  if (!target) throw notFound('Person');
  if (target.role === 'SYSADMIN') throw new AppError('FORBIDDEN', 403, 'The system admin account cannot be changed here.');
  if (targetId === actor.id) throw new AppError('FORBIDDEN', 403, 'You cannot change your own role or account.');
  const touchesAdmin = target.role === 'ADMIN' || input.role === 'ADMIN';
  if (touchesAdmin && !can(actor.role, 'people.grantAdmin')) throw new AppError('FORBIDDEN', 403, 'Only the system admin can change admins.');
  if (input.active !== undefined && input.active !== (target.active !== false)) return setActive(actor, target, input.active);

  const role = input.role ?? target.role;
  let managerId = input.managerId === undefined ? target.managerId : input.managerId;
  if (role === 'ADMIN') managerId = null; // admins sit at the top

  const reports = await User.countDocuments({ managerId: targetId });
  if (role === 'EMPLOYEE' && reports > 0) {
    throw new AppError('HAS_REPORTS', 409, `${target.name} still has ${reports} people reporting to them. Move them to another manager first.`);
  }

  if (target.role === 'ADMIN' && role !== 'ADMIN') await assertNotSomeonesHod(target);

  let hodId: string | null = null;
  if (managerId) {
    if (managerId === targetId) throw new AppError('SELF_MANAGER', 400, 'Someone cannot report to themselves.');
    const manager = await User.findOne({ clerkId: managerId }).lean();
    if (!manager || manager.active === false || !['MANAGER', 'ADMIN'].includes(manager.role)) {
      throw new AppError('INVALID_MANAGER', 400, 'Pick a manager or admin as the reporting manager.');
    }
    if (role === 'MANAGER' && manager.role !== 'ADMIN') {
      throw new AppError('INVALID_MANAGER', 400, 'Managers report to an admin (HOD).');
    }
    // No loops: walk up from the new manager; we must never reach the person being moved.
    let cursor: string | null | undefined = manager.managerId;
    for (let depth = 0; cursor && depth < 20; depth++) {
      if (cursor === targetId) throw new AppError('CYCLE', 400, 'That would create a reporting loop.');
      cursor = (await User.findOne({ clerkId: cursor }).select('managerId').lean())?.managerId;
    }
    hodId = manager.role === 'ADMIN' ? manager.clerkId : (manager.hodId ?? manager.managerId ?? manager.clerkId);
  }

  const department = input.department ?? target.department;
  const joinedOn = input.joinedOn === undefined ? target.joinedOn ?? null : input.joinedOn;
  await User.updateOne({ clerkId: targetId }, { $set: { role, managerId, hodId, department, joinedOn } });
  forgetUser(targetId);

  // Requests this person is still waiting on follow them to the new reporting line (no orphans).
  if (managerId !== target.managerId) {
    await LeaveRequest.updateMany(
      { employeeId: targetId, status: { $in: ['PENDING_MANAGER', 'INFO_REQUESTED'] }, stage: 'MANAGER' },
      { $set: { managerId: managerId ?? hodId ?? targetId, hodId: hodId ?? managerId ?? targetId }, $inc: { version: 1 } },
    );
  }

  // If a manager moved under a different admin, their reports' second-level approver follows.
  if (role === 'MANAGER') {
    const reportIds = (await User.find({ managerId: targetId }).select('clerkId').lean()).map((u) => u.clerkId);
    await User.updateMany({ managerId: targetId }, { $set: { hodId: hodId ?? targetId } });
    reportIds.forEach(forgetUser);
  }

  await record(actor, {
    action: role !== target.role ? 'ROLE_CHANGED' : 'ORG_CHANGED',
    meta: { targetId, target: target.name, before: { role: target.role, managerId: target.managerId, department: target.department, joinedOn: target.joinedOn ?? null }, after: { role, managerId, department, joinedOn } },
  });
  return User.findOne({ clerkId: targetId }).lean();
}

type Target = { clerkId: string; name: string; role: string };

async function assertNotSomeonesHod(target: Target) {
  const n = await User.countDocuments({ hodId: target.clerkId, active: { $ne: false } });
  const waiting = await LeaveRequest.countDocuments({ hodId: target.clerkId, status: { $in: OPEN_STATUSES } });
  if (n || waiting) throw new AppError('STILL_APPROVER', 409, `${target.name} is still the second-level approver for others. Move those teams to another admin first.`);
}

/** Deactivating blocks sign-in and closes their open requests. Their history stays. */
async function setActive(actor: CurrentUser, target: Target, active: boolean) {
  if (!active) {
    const reports = await User.countDocuments({ managerId: target.clerkId, active: { $ne: false } });
    if (reports) throw new AppError('HAS_REPORTS', 409, `${target.name} still has ${reports} ${reports === 1 ? 'person' : 'people'} reporting to them. Move them to another manager first.`);
    if (target.role === 'ADMIN') await assertNotSomeonesHod(target);
    const undecided = await LeaveRequest.countDocuments({ managerId: target.clerkId, status: { $in: OPEN_STATUSES } });
    if (undecided) throw new AppError('STILL_APPROVER', 409, `${target.name} still has ${undecided} leave ${undecided === 1 ? 'request' : 'requests'} to decide.`);
  }
  await User.updateOne({ clerkId: target.clerkId }, { $set: { active } });
  forgetUser(target.clerkId);
  if (!active) {
    const open = (await LeaveRequest.find({ employeeId: target.clerkId, status: { $in: OPEN_STATUSES } }).lean()) as unknown as LeaveRequestDoc[];
    for (const r of open) {
      await applyTransition(r, { status: 'CANCELLED', stage: r.stage });
      await record(actor, { requestId: r._id, action: 'CANCELLED', fromStatus: r.status, toStatus: 'CANCELLED', comment: 'Account deactivated' });
    }
  }
  await record(actor, { action: active ? 'PERSON_REACTIVATED' : 'PERSON_DEACTIVATED', meta: { targetId: target.clerkId, target: target.name, before: { active: !active }, after: { active } } });
  return User.findOne({ clerkId: target.clerkId }).lean();
}
