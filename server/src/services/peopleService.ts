import { z } from 'zod';
import { User } from '../models/User.js';
import { Department } from '../models/Department.js';
import { Invite } from '../models/Invite.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { AppError } from '../domain/errors.js';
import { pageSchema } from '../domain/schemas.js';
import { DEMO_EMAIL, isDemoAddress } from '../domain/demo.js';
import { toCurrentUser } from '../auth/requireAuth.js';
import type { CurrentUser } from '../auth/user.js';
import { record } from './auditService.js';
import { escapeRegex } from './approvalService.js';

/** A demo login is public, so company-wide lists show it only the demo company, never real sign-ups. */
export const visiblePeople = (viewer: CurrentUser): Record<string, unknown> => (isDemoAddress(viewer.email) ? { email: DEMO_EMAIL } : {});

const text = z.string().trim().max(80).optional().default('');
export const peopleQuerySchema = z.object({
  q: text, role: text, department: text, managerId: text,
  status: z.enum(['active', 'inactive', 'noteam', 'all']).catch('active'),
  ...pageSchema,
});

export async function listPeople(viewer: CurrentUser, query: z.infer<typeof peopleQuerySchema>) {
  const and: Record<string, unknown>[] = [visiblePeople(viewer)];
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), 'i');
    // Demo viewers cannot see real emails, so they cannot search by them either (the filter above already hides those people).
    and.push({ $or: [{ name: rx }, { email: rx }, { employeeCode: rx }, { jobTitle: rx }] });
  }
  if (query.role) and.push({ role: query.role });
  if (query.department) and.push({ department: query.department });
  if (query.managerId) and.push({ managerId: query.managerId });
  if (query.status === 'active') and.push({ active: { $ne: false } });
  if (query.status === 'inactive') and.push({ active: false });
  if (query.status === 'noteam') and.push({ active: { $ne: false }, role: { $in: ['EMPLOYEE', 'MANAGER'] }, managerId: null });
  const filter = { $and: and };

  const [people, total, leads] = await Promise.all([
    User.find(filter).sort({ name: 1, _id: 1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    User.countDocuments(filter),
    User.find({ ...visiblePeople(viewer), role: { $in: ['MANAGER', 'ADMIN'] }, active: { $ne: false } }).select('clerkId name role department').sort({ name: 1 }).lean(),
  ]);
  const nameOf = new Map(leads.map((l) => [l.clerkId, l.name]));
  return {
    items: people.map((p) => ({ ...toCurrentUser(p), active: p.active !== false, managerName: p.managerId ? nameOf.get(p.managerId) ?? null : null })),
    total, page: query.page, pageSize: query.pageSize,
    leads: leads.map((l) => ({ id: l.clerkId, name: l.name, role: l.role, department: l.department })),
  };
}

export const departmentSchema = z.object({ name: z.string().trim().min(2, 'Give the department a name.').max(60) });
export const staffingSchema = z.object({ minPresent: z.coerce.number().int().min(0).max(1000) });

export async function listDepartments(viewer: CurrentUser) {
  const [saved, people] = await Promise.all([
    Department.find().lean(),
    User.find({ ...visiblePeople(viewer), active: { $ne: false } }).select('name role department').lean(),
  ]);
  const names = new Set([...saved.map((d) => d.name), ...people.map((p) => p.department ?? 'Unassigned')]);
  return [...names].sort().map((name) => {
    const members = people.filter((p) => (p.department ?? 'Unassigned') === name);
    return { name, minPresent: saved.find((d) => d.name === name)?.minPresent ?? 0, people: members.length, managers: members.filter((m) => m.role === 'MANAGER').map((m) => m.name) };
  });
}

const exists = async (name: string) => !!(await Department.exists({ name })) || !!(await User.exists({ department: name }));

export async function addDepartment(actor: CurrentUser, name: string) {
  if (await exists(name)) throw new AppError('DEPARTMENT_EXISTS', 409, `There is already a department called ${name}.`, { name: 'Already exists' });
  await Department.create({ name });
  await record(actor, { action: 'DEPARTMENT_ADDED', meta: { target: name } });
  return { name };
}

/** Renaming moves everyone in it, and their requests, to the new name. */
export async function renameDepartment(actor: CurrentUser, from: string, to: string) {
  if (!(await exists(from))) throw new AppError('NOT_FOUND', 404, 'Department not found.');
  if (from === to) return { name: to };
  if (await exists(to)) throw new AppError('DEPARTMENT_EXISTS', 409, `There is already a department called ${to}.`, { name: 'Already exists' });
  await Department.updateOne({ name: from }, { $set: { name: to } }, { upsert: true });
  await Promise.all([User, Invite, LeaveRequest].map((m) => (m as typeof User).updateMany({ department: from }, { $set: { department: to } })));
  await record(actor, { action: 'DEPARTMENT_RENAMED', meta: { target: to, before: { name: from }, after: { name: to } } });
  return { name: to };
}

/** How many people a department needs on a working day. Approvers and the calendar warn when leave goes below it. */
export async function setStaffing(actor: CurrentUser, name: string, minPresent: number) {
  if (!(await exists(name))) throw new AppError('NOT_FOUND', 404, 'Department not found.');
  const before = await Department.findOneAndUpdate({ name }, { $set: { minPresent } }, { upsert: true }).lean();
  await record(actor, { action: 'STAFFING_CHANGED', meta: { target: name, before: { minPresent: before?.minPresent ?? 0 }, after: { minPresent } } });
  return { name, minPresent };
}

export async function removeDepartment(actor: CurrentUser, name: string) {
  const people = await User.countDocuments({ department: name });
  if (people) throw new AppError('DEPARTMENT_IN_USE', 409, `${name} still has ${people} ${people === 1 ? 'person' : 'people'}. Move them to another department first.`);
  const gone = await Department.findOneAndDelete({ name });
  if (!gone) throw new AppError('NOT_FOUND', 404, 'Department not found.');
  await record(actor, { action: 'DEPARTMENT_REMOVED', meta: { target: name } });
  return { ok: true };
}
