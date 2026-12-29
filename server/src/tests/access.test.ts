/** Who can do what, what the public demo can and cannot touch, and what the audit log reveals. */
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { act, app, apply, as, day, header, people, person, saveUser, today, uploadDoc, useDatabase, type Who } from './helpers.js';
import { DEMO_LOGINS, demoEmail } from '../domain/demo.js';
import { PERMISSIONS, can, type Permission } from '../domain/permissions.js';
import { resetDemo } from '../services/demoService.js';
import { AuditLog } from '../models/AuditLog.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Settings } from '../models/Settings.js';
import { User } from '../models/User.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const ROUTES: [Method, string, Permission][] = [
  ['post', '/leaves', 'leave.apply'], ['post', '/leaves/preview', 'leave.apply'], ['put', '/leaves/x', 'leave.apply'],
  ['get', '/approvals', 'approvals.decide'], ['get', '/approvals/x', 'approvals.decide'], ['post', '/approvals/x/actions', 'approvals.decide'], ['post', '/approvals/bulk-approve', 'approvals.decide'],
  ['get', '/team/requests', 'team.manage'], ['post', '/team/requests/x/decision', 'team.manage'], ['get', '/team/members', 'dashboard.view'],
  ['get', '/stats', 'dashboard.view'], ['get', '/stats/requests', 'dashboard.view'],
  ['get', '/people', 'people.manage'], ['patch', '/org/x', 'people.manage'], ['get', '/org/invites', 'people.manage'], ['post', '/org/invites', 'people.manage'], ['delete', '/org/invites/x', 'people.manage'],
  ['get', '/departments', 'people.manage'], ['post', '/departments', 'people.manage'], ['patch', '/departments/x', 'people.manage'], ['delete', '/departments/x', 'people.manage'], ['get', '/permissions', 'people.manage'],
  ['post', '/holidays', 'holidays.manage'], ['put', '/holidays/x', 'holidays.manage'], ['delete', '/holidays/x', 'holidays.manage'],
  ['put', '/settings', 'policy.manage'], ['post', '/settings/simulate', 'policy.manage'], ['put', '/departments/x/staffing', 'people.manage'],
  ['post', '/balances/adjust', 'people.manage'], ['post', '/org/import', 'people.manage'], ['post', '/org/import/check', 'people.manage'],
  ['post', '/blackouts', 'holidays.manage'], ['delete', '/blackouts/x', 'holidays.manage'],
  ['get', '/reports/month', 'reports.view'], ['get', '/reports/month/export', 'reports.view'], ['get', '/closing', 'reports.view'], ['post', '/closing', 'reports.view'],
  ['get', '/planner', 'leave.apply'], ['put', '/leaves/x/handover', 'leave.apply'], ['get', '/me/delegation', 'approvals.decide'], ['put', '/me/delegation', 'approvals.decide'], ['post', '/documents/x/verify', 'approvals.decide'],
  ['get', '/audit', 'audit.view'], ['get', '/audit/export', 'audit.view'],
];

describe('permissions', () => {
  useDatabase();
  it.each(['emp', 'mgr', 'hod', 'sys'] as Who[])('%s gets exactly the routes in the permission table', async (who) => {
    for (const [method, path, permission] of ROUTES) {
      const res = await request(app)[method](`/api${path}`).set(as(who)).send({});
      const refused = res.status === 403 && res.body.error?.code === 'FORBIDDEN';
      expect(refused, `${who} ${method} ${path} → ${res.status}`).toBe(!can(people[who].role, permission));
      expect(res.status, `${method} ${path}`).not.toBe(500);
    }
    expect(Object.keys(PERMISSIONS).length).toBeGreaterThan(0);
  });

  it("another person's leave and documents look like they don't exist", async () => {
    const doc = await uploadDoc('emp');
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0), documentIds: [doc] });
    for (const who of ['emp2', 'mgr2', 'sys'] as Who[]) {
      const calls = [
        request(app).get(`/api/leaves/${body._id}`), request(app).post(`/api/leaves/${body._id}/cancel`), request(app).post(`/api/leaves/${body._id}/remind`),
        request(app).get(`/api/documents/${doc}`),
      ];
      for (const call of calls) {
        const res = await call.set(as(who)).send();
        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain('Family trip');
      }
    }
  });
});

describe('people', () => {
  useDatabase();
  const patch = (who: Who, id: string, body: object) => request(app).patch(`/api/org/${id}`).set(as(who)).send(body);

  it('only the system admin can make or change admins', async () => {
    expect((await patch('hod', 'mgr', { role: 'ADMIN' })).status).toBe(403);
    expect((await patch('hod', 'emp', { department: 'Design' })).status).toBe(200);
    expect((await patch('sys', 'mgr2', { role: 'ADMIN' })).status).toBe(200);
  });

  it('nobody can be deactivated while others depend on them; then their open leave is closed', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await patch('hod', 'mgr', { active: false })).body.error.code).toBe('HAS_REPORTS');
    expect((await patch('sys', 'hod', { active: false })).body.error.code).toBe('HAS_REPORTS');
    expect((await patch('sys', 'hod', { role: 'MANAGER' })).body.error.code).toBe('STILL_APPROVER');
    expect((await patch('hod', 'emp', { active: false })).status).toBe(200);
    expect((await LeaveRequest.findById(body._id).lean())!.status).toBe('CANCELLED');
    const list = await request(app).get('/api/people?q=emp').set(as('hod'));
    expect(list.body.items.map((p: { id: string }) => p.id)).toEqual(['emp2']);
  });

  it('renaming a department moves its people; one in use cannot be removed', async () => {
    expect((await request(app).delete('/api/departments/Eng').set(as('hod'))).body.error.code).toBe('DEPARTMENT_IN_USE');
    await request(app).patch('/api/departments/Eng').set(as('hod')).send({ name: 'Platform' });
    expect(await User.countDocuments({ department: 'Platform' })).toBe(6);
  });
});

describe('public demo', () => {
  useDatabase();
  const ids = { sysadmin: 'd-sys', admin: 'd-admin', manager: 'd-mgr', employee: 'd-emp' };
  const demo = Object.fromEntries(DEMO_LOGINS.map((d) => [d.key, {
    ...person(ids[d.key], d.role, d.key === 'employee' ? ids.manager : d.key === 'manager' ? ids.admin : null, d.key === 'employee' || d.key === 'manager' ? ids.admin : null, demoEmail(d.key)),
  }])) as Record<keyof typeof ids, ReturnType<typeof person>>;
  beforeEach(async () => { for (const u of Object.values(demo)) await saveUser(u); await resetDemo(); });

  it('cannot change policy, people, holidays, departments or its own profile', async () => {
    const before = JSON.stringify([await Settings.findById('org').lean(), await User.find().sort({ clerkId: 1 }).lean()]);
    const calls: [Method, string, object][] = [
      ['put', '/settings', { longLeaveThresholdDays: 30, cancelNoticeDays: 0, quotas: { ANNUAL: 0 } }], ['patch', '/org/emp', { role: 'MANAGER', managerId: 'hod' }],
      ['post', '/org/invites', { email: 'a@b.com', name: 'Someone New', role: 'ADMIN', department: 'X' }], ['post', '/holidays', { date: day(3), name: 'Party' }],
      ['post', '/departments', { name: 'Hacked' }], ['patch', '/departments/Eng', { name: 'Hacked' }], ['patch', '/me', { name: 'Rude Name', jobTitle: 'xx', location: 'Pune' }],
    ];
    for (const [method, path, body] of calls) {
      const res = await request(app)[method](`/api${path}`).set(header(demo.sysadmin)).send(body);
      expect(res.body.error?.code, path).toBe('DEMO_READ_ONLY');
    }
    expect(JSON.stringify([await Settings.findById('org').lean(), await User.find().sort({ clerkId: 1 }).lean()])).toBe(before);
  });

  it('leave actions work, and the nightly reset wipes them', async () => {
    const free = (await apply(demo.employee, { fromDate: day(56), toDate: day(56), reason: 'Visitor was here' }));
    expect(free.status).toBe(201);
    expect((await act(demo.manager, free.body._id, 'APPROVE', 'Visitor comment')).status).toBe(200);
    await resetDemo();
    expect(await LeaveRequest.countDocuments({ reason: 'Visitor was here' })).toBe(0);
    expect(await AuditLog.countDocuments({ comment: /Visitor/ })).toBe(0);
  });

  it('the reset leaves real people and their requests alone', async () => {
    const real = await apply('emp', { fromDate: day(0), toDate: day(0) });
    await resetDemo();
    expect(await LeaveRequest.exists({ _id: real.body._id })).toBeTruthy();
    expect(await User.countDocuments({ clerkId: { $in: Object.keys(people) } })).toBe(6);
  });

  it('seeds queues relative to today, with nothing overdue by date', async () => {
    const open = await LeaveRequest.find({ status: { $in: ['PENDING_MANAGER', 'PENDING_HOD'] }, leaveType: { $ne: 'SICK' } }).lean();
    expect(open.length).toBeGreaterThan(5);
    for (const r of open) expect(+r.fromDate).toBeGreaterThan(+today);
    for (const who of [demo.manager, demo.admin]) expect((await request(app).get('/api/approvals').set(header(who))).body.total).toBeGreaterThan(1);
  });

  it('never sends a real email address to a demo account', async () => {
    // A real sign-up joins the demo manager's team, which is the most a demo account can ever see of them.
    const real = person('real', 'EMPLOYEE', ids.manager, ids.admin, 'jane.private@gmail.com');
    await saveUser(real);
    await apply(real, { fromDate: day(0), toDate: day(0) });
    for (const path of ['/people?pageSize=100', '/team/members', '/audit?pageSize=100', '/audit/export', '/stats', '/approvals?pageSize=100', '/approvals?scope=all&pageSize=100', '/notifications', '/team/managers', '/me']) {
      for (const who of [demo.sysadmin, demo.admin, demo.manager]) {
        const res = await request(app).get(`/api${path}`).set(header(who));
        const leaked = (res.text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).filter((e) => !/vista-demo\.com$/.test(e));
        expect(leaked, path).toEqual([]);
      }
    }
    const listed = (await request(app).get('/api/people?pageSize=100').set(header(demo.sysadmin))).body.items.map((p: { id: string }) => p.id);
    expect(listed).not.toContain('emp'); // real people are not listed to the public at all
  });

  it('demo emails are previews, never sent', async () => {
    const inbox = await request(app).get('/api/notifications').set(header(demo.manager));
    expect(inbox.body.items[0].email.status).toBe('PREVIEW');
    const mail = await request(app).get(`/api/notifications/${inbox.body.items[0]._id}/email`).set(header(demo.manager));
    expect(mail.body.html).toContain('VISTA');
  });

  it('the daily job needs its secret', async () => {
    delete process.env.CRON_SECRET;
    expect((await request(app).get('/api/cron/daily')).status).toBe(503);
    process.env.CRON_SECRET = 'test-secret';
    expect((await request(app).get('/api/cron/daily')).status).toBe(401);
    expect((await request(app).get('/api/cron/daily').set('authorization', 'Bearer test-secret')).status).toBe(200);
  });
});

describe('audit log', () => {
  useDatabase();
  const log = (who: Who, qs = '') => request(app).get(`/api/audit?pageSize=100&${qs}`).set(as(who));

  it('records every kind of event in plain words, with no raw codes', async () => {
    const doc = await uploadDoc('emp');
    const { body: a } = await apply('emp', { fromDate: day(0), toDate: day(0), documentIds: [doc] });
    await request(app).put(`/api/leaves/${a._id}`).set(as('emp')).send({ leaveType: 'SICK', fromDate: day(1), toDate: day(1), reason: 'Changed plans', documentIds: [doc] });
    await act('mgr', a._id, 'REQUEST_INFO', 'Which doctor?');
    await request(app).post(`/api/leaves/${a._id}/cancel`).set(as('emp'));
    const { body: b } = await apply('emp', { fromDate: day(2), toDate: day(2) });
    await act('mgr', b._id, 'APPROVE');
    const { body: c } = await apply('emp', { fromDate: day(3), toDate: day(3) });
    await act('mgr', c._id, 'REJECT', 'No cover');
    await request(app).get(`/api/documents/${doc}`).set(as('mgr'));
    await request(app).put('/api/settings').set(as('sys')).send({ longLeaveThresholdDays: 5, cancelNoticeDays: 2, quotas: { ANNUAL: 20 } });
    await request(app).patch('/api/org/emp2').set(as('sys')).send({ role: 'MANAGER', managerId: 'hod' });

    const { items } = (await log('sys')).body;
    const labels = items.map((i: { label: string }) => i.label);
    for (const l of ['Applied for leave', 'Edited the request', 'Asked for more information', 'Withdrew the request', 'Approved', 'Rejected', 'Opened a document', 'Changed the leave policy', 'Changed a person’s role']) expect(labels).toContain(l);
    const shown = items.map((i: Record<string, unknown>) => JSON.stringify([i.label, i.from, i.to, i.changes, i.comment, i.about])).join();
    expect(shown).not.toMatch(/[A-Z]{3,}_[A-Z]{3,}|EMPLOYEE|MANAGER|ANNUAL/);

    const policy = items.find((i: { label: string }) => i.label === 'Changed the leave policy');
    expect(policy.changes).toEqual([
      { field: 'Second approval after (consecutive days)', before: '3', after: '5' },
      { field: 'Earned leave quota (days a year)', before: '18', after: '20' },
    ]);
    const role = items.find((i: { label: string }) => i.label === 'Changed a person’s role');
    expect(role).toMatchObject({ about: 'Emp2 Person', changes: expect.arrayContaining([{ field: 'Role', before: 'Employee', after: 'Manager' }]) });
  });

  it('hides reasons, comments and file names from anyone who is not part of the request', async () => {
    const doc = await uploadDoc('emp');
    await apply('emp', { leaveType: 'SICK', fromDate: day(0), toDate: day(0), reason: 'Private diagnosis', documentIds: [doc] });
    const sys = await log('sys');
    expect(sys.text).not.toMatch(/Private diagnosis|medical-note/);
    expect(sys.body.items.some((i: { commentHidden: boolean }) => i.commentHidden)).toBe(true);
    expect((await log('hod')).text).toContain('Private diagnosis'); // the HOD is one of its approvers
    expect((await log('sys', 'q=diagnosis')).body.total).toBe(0); // search must not confirm what is hidden
    expect((await request(app).get('/api/audit/export').set(as('sys'))).text).not.toContain('Private diagnosis');
  });

  it('filters by person, action and date, and pages', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    await act('mgr', body._id, 'APPROVE');
    expect((await log('hod', 'action=APPROVED')).body.total).toBe(1);
    expect((await log('hod', 'q=Emp Person')).body.total).toBe(2);
    expect((await log('hod', 'to=2020-01-01')).body.total).toBe(0);
    const page = (await request(app).get('/api/audit?pageSize=1&page=2').set(as('hod'))).body;
    expect(page.items).toHaveLength(1);
  });

  it('the export cannot smuggle in spreadsheet formulas', async () => {
    await apply('emp', { fromDate: day(0), toDate: day(0), reason: '=HYPERLINK("http://evil")' });
    expect((await request(app).get('/api/audit/export').set(as('hod'))).text).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});
