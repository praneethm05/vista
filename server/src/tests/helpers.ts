import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../createApp.js';
import { User } from '../models/User.js';
import { Settings } from '../models/Settings.js';
import { Holiday } from '../models/Holiday.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { addDays, formatDay, orgToday } from '../domain/dates.js';
import type { CurrentUser, Role } from '../auth/user.js';

process.env.NODE_ENV = 'test';
export const app = createApp({ connect: false });

export function person(id: string, role: Role, managerId: string | null, hodId: string | null, email = `${id}@x.com`): CurrentUser {
  return { id, name: `${id[0].toUpperCase()}${id.slice(1)} Person`, email, role, department: 'Eng', employeeCode: `VST-${id}`, jobTitle: '', phone: '', location: 'Bengaluru', managerId, hodId, avatarSeed: id };
}
export const people = {
  emp: person('emp', 'EMPLOYEE', 'mgr', 'hod'),
  emp2: person('emp2', 'EMPLOYEE', 'mgr', 'hod'),
  mgr: person('mgr', 'MANAGER', 'hod', 'hod'),
  mgr2: person('mgr2', 'MANAGER', 'hod', 'hod'),
  hod: person('hod', 'ADMIN', null, null),
  sys: person('sys', 'SYSADMIN', null, null),
};
export type Who = keyof typeof people;
export const header = (u: CurrentUser) => ({ 'x-test-user': JSON.stringify(u) });
export const as = (w: Who | CurrentUser) => header(typeof w === 'string' ? people[w] : w);

export const today = orgToday();
/** A Monday at least a week away. Days are counted from it, so weekends are always at 5, 6, 12, 13… */
export const monday = (() => { let d = addDays(today, 7); while (d.getUTCDay() !== 1) d = addDays(d, 1); return d; })();
export const day = (n: number) => formatDay(addDays(monday, n));
export const fromToday = (n: number) => formatDay(addDays(today, n));

export const saveUser = (u: CurrentUser) =>
  User.create({ clerkId: u.id, name: u.name, email: u.email, role: u.role, employeeCode: u.employeeCode, department: u.department, location: u.location, managerId: u.managerId, hodId: u.hodId });

/** Tests decide their own holidays: the India defaults would move with the calendar. */
export function useDatabase() {
  let mongo: MongoMemoryServer;
  beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri());
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  });
  afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
  beforeEach(async () => {
    // Emptying collections keeps their indexes, so the database's own guarantees are tested too.
    await Promise.all(Object.values(mongoose.models).map((m) => m.deleteMany({})));
    const y = today.getUTCFullYear();
    await Settings.create({ _id: 'org', holidayYears: [y - 1, y, y + 1, y + 2] });
    for (const u of Object.values(people)) await saveUser(u);
  });
}
export const holiday = (date: string, name = 'Test Day', location: string | null = null) => Holiday.create({ date, name, location });

export async function uploadDoc(who: Who | CurrentUser) {
  const res = await request(app).post('/api/documents').set(as(who)).attach('file', Buffer.from('%PDF-1.4 test'), { filename: 'medical-note.pdf', contentType: 'application/pdf' });
  expect(res.status).toBe(201);
  return res.body.id as string;
}
export const apply = (who: Who | CurrentUser, body: object) => request(app).post('/api/leaves').set(as(who)).send({ leaveType: 'ANNUAL', reason: 'Family trip', ...body });
export const preview = (who: Who, body: object) => request(app).post('/api/leaves/preview').set(as(who)).send({ leaveType: 'ANNUAL', ...body });
export const act = (who: Who | CurrentUser, id: string, action: string, comment = '', extra = {}) => request(app).post(`/api/approvals/${id}/actions`).set(as(who)).send({ action, comment, ...extra });
export const balance = async (who: Who, code: string, year = monday.getUTCFullYear()) =>
  (await request(app).get(`/api/balances?year=${year}`).set(as(who))).body.find((b: { code: string }) => b.code === code);

/** Puts a request straight into the database, for states that take days to reach. */
export const insertRequest = (over: Record<string, unknown> = {}) =>
  LeaveRequest.create({
    employeeId: 'emp', employeeName: 'Emp Person', employeeEmail: 'emp@x.com', department: 'Eng', managerId: 'mgr', hodId: 'hod', leaveType: 'ANNUAL',
    fromDate: monday, toDate: monday, calendarDays: 1, workingDays: 1, reason: 'Family trip', documentIds: [], requiresHod: false, status: 'PENDING_MANAGER', stage: 'MANAGER', ...over,
  });
