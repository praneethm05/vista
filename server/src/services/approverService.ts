import { User } from '../models/User.js';
import { AppError } from '../domain/errors.js';
import { isDemoAddress } from '../domain/demo.js';
import type { CurrentUser } from '../auth/user.js';

/**
 * Who decides this person's leave. Nobody ever ends up as their own approver:
 *  - employees and managers: their manager, then the HOD for long leave
 *  - an admin (HOD) has nobody above them, so another admin decides, or the system admin if there is no other
 */
export async function resolveApprovers(user: CurrentUser): Promise<{ managerId: string; hodId: string }> {
  if (user.managerId && user.managerId !== user.id) {
    const hodId = user.hodId && user.hodId !== user.id ? user.hodId : user.managerId;
    return { managerId: user.managerId, hodId };
  }
  if (user.role !== 'ADMIN') {
    throw new AppError('NO_TEAM', 422, 'Join a team first: once your manager accepts you, you can apply for leave.');
  }
  const others = await User.find({ role: { $in: ['ADMIN', 'SYSADMIN'] }, clerkId: { $ne: user.id }, active: { $ne: false } })
    .select('clerkId role email').sort({ role: 1, createdAt: 1 }).lean(); // ADMIN sorts before SYSADMIN
  // Demo requests stay inside the demo, real ones outside it.
  const peer = others.find((o) => isDemoAddress(o.email) === isDemoAddress(user.email));
  if (!peer) throw new AppError('NO_APPROVER', 422, 'There is nobody else who can approve your leave yet. Add another admin first.');
  return { managerId: peer.clerkId, hodId: peer.clerkId };
}
