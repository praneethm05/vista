/** Coverage, the team calendar, automatic approval, month end and people tools. */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { act, app, apply, as, day, holiday, insertRequest, monday, people, person, saveUser, today, uploadDoc, useDatabase, type Who } from './helpers.js';
import { addDays, formatDay } from '../domain/dates.js';
import { AuditLog } from '../models/AuditLog.js';
import { Notification } from '../models/Notification.js';
import { Settings } from '../models/Settings.js';
import { User } from '../models/User.js';
import { getPolicy } from '../services/settingsService.js';
import { sendDigests } from '../services/lifecycleService.js';

const get = (who: Who, path: string) => request(app).get(`/api${path}`).set(as(who));
const send = (who: Who, method: 'post' | 'put' | 'delete', path: string, body: object = {}) => request(app)[method](`/api${path}`).set(as(who)).send(body);
const policy = (patch: object) => Settings.updateOne({ _id: 'org' }, { $set: patch });
const monthOf = (d: Date) => formatDay(d).slice(0, 7);
const lastMonth = monthOf(addDays(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), -1));
/** First Monday-to-Friday day of last month. */
const lastMonthDay = (() => { let d = new Date(`${lastMonth}-01T00:00:00Z`); while ([0, 6].includes(d.getUTCDay())) d = addDays(d, 1); return d; })();

describe('coverage and calendar', () => {
  useDatabase();
  const month = monthOf(monday);

  it('says in words what approving does to the team, and suggests free dates', async () => {
    await saveUser(person('emp3', 'EMPLOYEE', 'mgr', 'hod'));
    await insertRequest({ employeeId: 'emp2', employeeName: 'Emp2 Person', status: 'APPROVED' });
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    const { coverage } = (await get('mgr', `/approvals/${body._id}`)).body.request.insights;
    expect(coverage).toMatchObject({ level: 'HIGH', off: 2, team: 3 });
    expect(coverage.text).toMatch(/2 of 3 people in the team would be off/);
    expect(coverage.suggestion.from).not.toBe(day(0));
  });

  it('warns when a department falls below its minimum', async () => {
    await send('hod', 'put', '/departments/Eng/staffing', { minPresent: 6 });
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await get('mgr', `/approvals/${body._id}`)).body.request.insights.coverage).toMatchObject({ level: 'HIGH', text: expect.stringMatching(/needs at least 6/) });
  });

  it('colleagues see that someone is off, never why; people outside the team see nothing', async () => {
    await insertRequest({ leaveType: 'SICK', status: 'APPROVED', reason: 'Private' });
    const seen = (await get('emp2', `/calendar?month=${month}`)).body;
    const emp = seen.people.find((p: { id: string }) => p.id === 'emp');
    expect(emp.leaves[0]).toMatchObject({ approved: true, leaveType: null, requestId: null });
    expect(JSON.stringify(seen)).not.toMatch(/SICK|Private/);
    expect((await get('mgr', `/calendar?month=${month}`)).body.people.find((p: { id: string }) => p.id === 'emp').leaves[0].leaveType).toBe('SICK');
    const other = person('other', 'EMPLOYEE', 'mgr2', 'hod');
    await saveUser(other);
    const res = await request(app).get(`/api/calendar?month=${month}`).set(as(other));
    expect(res.body.people.map((p: { id: string }) => p.id)).toEqual(['other']);
  });

  it('marks weekends, holidays and blocked dates', async () => {
    await holiday(day(1), 'Test Day');
    await send('hod', 'post', '/blackouts', { from: day(2), to: day(2), name: 'Audit day' });
    const all = [...(await get('hod', `/calendar?month=${month}`)).body.days, ...(monthOf(addDays(monday, 5)) === month ? [] : (await get('hod', `/calendar?month=${monthOf(addDays(monday, 5))}`)).body.days)];
    const on = (n: number) => all.find((d: { date: string }) => d.date === day(n)) ;
    expect(on(5).weekend).toBe(true);
    expect(on(1).holiday).toBe('Test Day');
    expect(on(2).blackout).toBe('Audit day');
  });

  it('plans long weekends around holidays without clashing with leave already taken', async () => {
    await holiday(day(8), 'Midweek Day'); // a Tuesday: taking Monday gives four days off
    const [plan] = (await get('emp', '/planner')).body;
    expect(plan).toMatchObject({ holiday: 'Midweek Day', daysOff: 4, leaveDays: 1, apply: { from: day(7), to: day(7) } });
    await apply('emp', { fromDate: day(7), toDate: day(7) });
    expect((await get('emp', '/planner')).body).toEqual([]);
  });
});

describe('automatic approval', () => {
  useDatabase();
  it('is off unless switched on', async () => {
    expect((await apply('emp', { fromDate: day(0), toDate: day(0) })).body.status).toBe('PENDING_MANAGER');
  });
  it('takes only short ordinary leave with nobody else away', async () => {
    await policy({ autoApproveMaxDays: 2 });
    const low = await apply('emp', { fromDate: day(0), toDate: day(1) });
    expect(low.body.status).toBe('APPROVED');
    expect(await AuditLog.findOne({ action: 'APPROVED' }).lean()).toMatchObject({ actorRole: 'SYSTEM', meta: { auto: true } });
    expect((await Notification.findOne({ userId: 'mgr' }).lean())!.title).toMatch(/approved automatically/);
    expect((await apply('emp2', { fromDate: day(1), toDate: day(1) })).body.status).toBe('PENDING_MANAGER'); // a colleague is off
    expect((await apply('emp', { fromDate: day(7), toDate: day(9) })).body.status).toBe('PENDING_MANAGER'); // too long
    expect((await apply('emp', { leaveType: 'SICK', fromDate: day(14), toDate: day(14) })).body.status).toBe('PENDING_MANAGER'); // protected
  });
});

describe('month end', () => {
  useDatabase();
  it('the payroll export separates paid from unpaid days and never names the kind of leave', async () => {
    await insertRequest({ leaveType: 'UNPAID', status: 'APPROVED', fromDate: lastMonthDay, toDate: lastMonthDay });
    await insertRequest({ employeeId: 'emp2', leaveType: 'SICK', status: 'APPROVED', fromDate: lastMonthDay, toDate: lastMonthDay, halfDay: 'FIRST', workingDays: 0.5 });
    const rows = (await get('hod', `/reports/month?month=${lastMonth}`)).body.rows;
    const row = (id: string) => rows.find((r: { id: string }) => r.id === id);
    expect(row('emp')).toMatchObject({ unpaid: 1, paid: 0, payable: row('emp').workingDays - 1 });
    expect(row('emp2')).toMatchObject({ unpaid: 0, paid: 0.5 });
    const file = await get('hod', `/reports/month/export?month=${lastMonth}`);
    expect(file.headers['content-type']).toMatch(/csv/);
    expect(file.text).not.toMatch(/sick/i);
    expect(await AuditLog.countDocuments({ action: 'REPORT_EXPORTED' })).toBe(1);
  });

  it('cannot be signed off while leave in it is undecided', async () => {
    const open = await insertRequest({ leaveType: 'SICK', fromDate: lastMonthDay, toDate: lastMonthDay });
    expect((await send('hod', 'post', '/closing', { month: lastMonth })).body.error.code).toBe('OPEN_ITEMS');
    await act('mgr', String(open._id), 'REJECT', 'No note given');
    expect((await send('hod', 'post', '/closing', { month: lastMonth })).body.closed).toMatchObject({ byName: 'Hod Person' });
    expect((await send('hod', 'post', '/closing', { month: lastMonth })).body.error.code).toBe('ALREADY_CLOSED');
    expect((await send('hod', 'post', '/closing', { month: monthOf(today) })).body.error.code).toBe('MONTH_NOT_OVER');
  });

  it('approvers can mark a document as checked; others cannot', async () => {
    const id = await uploadDoc('emp');
    await apply('emp', { leaveType: 'WELLNESS', fromDate: day(0), toDate: day(0), documentIds: [id] });
    expect((await send('mgr2', 'post', `/documents/${id}/verify`)).status).toBe(404);
    expect((await send('mgr', 'post', `/documents/${id}/verify`)).status).toBe(200);
  });
});

describe('dashboard', () => {
  useDatabase();
  it('every number opens a list with exactly that many requests', async () => {
    await insertRequest(); await insertRequest({ employeeId: 'emp2', employeeName: 'Emp2 Person', status: 'APPROVED', fromDate: today, toDate: today });
    const s = (await get('sys', '/stats')).body;
    const count = async (qs: string) => (await get('sys', `/stats/requests?${qs}`)).body.total;
    expect(await count('status=OPEN')).toBe(s.pending);
    expect(await count(`status=APPROVED&from=${s.monthStart}&to=${s.monthEnd}`)).toBe(s.approvedThisMonth);
    expect(await count(`status=APPROVED&type=ANNUAL&from=${s.yearStart}`)).toBe(s.byType.find((t: { code: string }) => t.code === 'ANNUAL').requests);
  });

  it('does not reveal who took sensitive leave to people who did not approve it', async () => {
    await insertRequest({ leaveType: 'SICK', status: 'APPROVED', fromDate: today, toDate: today });
    const s = (await get('sys', '/stats')).body;
    expect(s.roster.find((r: { id: string }) => r.id === 'emp')).toMatchObject({ status: 'ON_LEAVE', leaveType: null });
    expect((await get('sys', '/stats/requests?type=SICK')).body).toMatchObject({ items: [], hidden: 1 });
    expect((await get('sys', '/stats/requests')).body.items[0].leaveType).toBeNull();
    expect((await get('hod', '/stats/requests?type=SICK')).body.total).toBe(1);
  });
});

describe('people and policy tools', () => {
  useDatabase();
  it('checks an import first, saves only when confirmed, and explains each bad row', async () => {
    const rows = [
      { name: 'New Joiner', email: 'new@x.com', role: 'employee', managerEmail: 'mgr@x.com' },
      { name: 'No Manager', email: 'nm@x.com', role: 'employee', managerEmail: 'ghost@x.com' },
      { name: 'Twice', email: 'new@x.com', role: 'employee', managerEmail: 'mgr@x.com' },
      { name: 'Already Here', email: 'emp@x.com', role: 'employee', managerEmail: 'mgr@x.com' },
    ];
    const check = await send('hod', 'post', '/org/import/check', { rows });
    expect(check.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false, false, false]);
    expect((await get('hod', '/org/invites')).body).toHaveLength(0);
    expect((await send('hod', 'post', '/org/import', { rows })).body.ok).toBe(1);
    expect((await get('hod', '/org/invites')).body).toHaveLength(1);
  });

  it('shows who a policy change affects without saving it', async () => {
    await insertRequest({ status: 'APPROVED', leaveType: 'CASUAL', workingDays: 5, fromDate: today, toDate: today });
    const res = await send('sys', 'post', '/settings/simulate', { quotas: { CASUAL: 4 } });
    const casual = res.body.types.find((t: { code: string }) => t.code === 'CASUAL');
    expect(casual).toMatchObject({ changed: 5, belowZero: [{ id: 'emp', before: 1, after: -1 }] });
    expect(res.body.words.length).toBeGreaterThan(4);
    expect((await getPolicy()).quotas.CASUAL).toBe(6);
  });

  it('a profile shows colleagues contact details only, and keeps sensitive leave from HR', async () => {
    await insertRequest({ leaveType: 'BEREAVEMENT', status: 'APPROVED', fromDate: addDays(today, -3), toDate: addDays(today, -3) });
    await User.updateOne({ clerkId: 'emp' }, { $set: { phone: '9999999999' } });
    expect((await get('emp2', '/people/emp/profile')).body).toMatchObject({ full: false, history: [], balances: [], phone: '', manager: { id: 'mgr' } });
    expect((await get('mgr', '/people/emp/profile')).body.history[0].label).toBe('Bereavement leave');
    const hr = (await get('sys', '/people/emp/profile')).body;
    expect(hr).toMatchObject({ full: true, canAdjust: true, history: [{ label: 'Leave', canOpen: false }] });
    expect(JSON.stringify(hr.balances)).not.toMatch(/BEREAVEMENT|SICK/);
    expect((await get('mgr2', '/people/emp/profile')).status).toBe(404);
  });

  it('a handover names a cover from the team and tells them once', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    const save = (coverId: string, items: object[]) => send('emp', 'put', `/leaves/${body._id}/handover`, { coverId, items });
    expect((await save('sys', [])).body.error.code).toBe('INVALID_COVER');
    expect((await save('emp2', [{ text: 'Reply to the client' }])).status).toBe(200);
    await save('emp2', [{ text: 'Reply to the client', done: true }]);
    expect(await Notification.countDocuments({ userId: 'emp2' })).toBe(1);
    expect((await send('emp2', 'put', `/leaves/${body._id}/handover`, { coverId: 'emp', items: [] })).status).toBe(404);
  });

  it('sends one morning summary per approver', async () => {
    await insertRequest(); await insertRequest({ employeeId: 'emp2', employeeName: 'Emp2 Person', stageSince: addDays(today, -9) });
    expect(await sendDigests()).toBe(1);
    expect(await Notification.findOne({ userId: 'mgr', kind: 'DIGEST' }).lean()).toMatchObject({ title: '2 leave requests are waiting for you', body: expect.stringContaining('1 past the deadline') });
  });
});
