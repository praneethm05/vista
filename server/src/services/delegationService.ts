import { z } from 'zod';
import { User } from '../models/User.js';
import { AppError } from '../domain/errors.js';
import { formatDay, orgToday } from '../domain/dates.js';
import { can } from '../domain/permissions.js';
import { isDemoAddress } from '../domain/demo.js';
import type { CurrentUser, Role } from '../auth/user.js';
import { record } from './auditService.js';

const activeToday = () => { const t = formatDay(orgToday()); return { 'delegation.from': { $lte: t }, 'delegation.to': { $gte: t } }; };

/** The people whose approvals this person may decide today: their own, plus anyone who delegated to them. */
export async function actsFor(userId: string): Promise<{ id: string; name: string }[]> {
  return (await User.find({ 'delegation.toId': userId, ...activeToday(), active: { $ne: false } }).select('clerkId name').lean()).map((u) => ({ id: u.clerkId, name: u.name }));
}

/** Who should also hear about something sent to this approver. */
export async function delegateOf(userId: string): Promise<string | null> {
  return (await User.findOne({ clerkId: userId, ...activeToday() }).select('delegation').lean())?.delegation?.toId ?? null;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.');
export const delegationSchema = z.object({ toId: z.string().min(1, 'Choose a person.'), from: day, to: day })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'The last day must be on or after the first.' });

/** Anyone who may decide leave at all, from the same world (demo or real). */
export async function candidates(user: CurrentUser) {
  const people = await User.find({ role: { $in: ['MANAGER', 'ADMIN', 'SYSADMIN'] }, clerkId: { $ne: user.id }, active: { $ne: false } }).select('clerkId name role department email').sort({ name: 1 }).lean();
  return people.filter((p) => isDemoAddress(p.email) === isDemoAddress(user.email)).map((p) => ({ id: p.clerkId, name: p.name, role: p.role, department: p.department }));
}

export async function getDelegation(user: CurrentUser) {
  const mine = (await User.findOne({ clerkId: user.id }).select('delegation').lean())?.delegation;
  const [options, covering] = await Promise.all([candidates(user), actsFor(user.id)]);
  const current = mine?.to && mine.to >= formatDay(orgToday()) ? { ...mine, name: options.find((o) => o.id === mine.toId)?.name ?? 'Someone' } : null;
  return { current, options, covering };
}

export async function setDelegation(user: CurrentUser, input: z.infer<typeof delegationSchema>) {
  if (input.to < formatDay(orgToday())) throw new AppError('DATE_IN_PAST', 400, 'Those dates are in the past.', { to: 'In the past' });
  const to = (await candidates(user)).find((c) => c.id === input.toId);
  if (!to || !can(to.role as Role, 'approvals.decide')) throw new AppError('INVALID_DELEGATE', 400, 'Choose someone who can approve leave.', { toId: 'Not available' });
  await User.updateOne({ clerkId: user.id }, { $set: { delegation: input } });
  await record(user, { action: 'DELEGATION_SET', meta: { target: to.name, before: {}, after: { from: input.from, to: input.to } } });
  return getDelegation(user);
}

export async function endDelegation(user: CurrentUser) {
  await User.updateOne({ clerkId: user.id }, { $set: { delegation: null } });
  await record(user, { action: 'DELEGATION_ENDED' });
  return getDelegation(user);
}
