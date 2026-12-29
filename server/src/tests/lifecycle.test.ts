/** Approval queue, reminders, escalation, expiry and notifications. */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { act, app, apply, as, balance, day, holiday, insertRequest, today, uploadDoc, useDatabase } from './helpers.js';
import { addDays } from '../domain/dates.js';
import { sweepOverdue } from '../services/lifecycleService.js';
import { AuditLog } from '../models/AuditLog.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Notification } from '../models/Notification.js';

const queue = (who: 'mgr' | 'hod' | 'sys', qs = '') => request(app).get(`/api/approvals?${qs}`).set(as(who));
const kinds = async (userId: string) => (await Notification.find({ userId }).sort({ createdAt: 1 }).lean()).map((n) => n.kind);

describe('approval queue', () => {
  useDatabase();
  it('searches, filters, sorts and pages', async () => {
    await insertRequest({ fromDate: addDays(today, 20), toDate: addDays(today, 20) });
    await insertRequest({ employeeId: 'emp2', employeeName: 'Zoya Mirza', department: 'Design', leaveType: 'SICK', fromDate: addDays(today, 5), toDate: addDays(today, 5) });
    await insertRequest({ employeeId: 'emp2', employeeName: 'Zoya Mirza', status: 'APPROVED', fromDate: addDays(today, 40), toDate: addDays(today, 40) });
    const names = (r: { body: { items: { employeeName: string }[] } }) => r.body.items.map((i) => i.employeeName);
    expect(names(await queue('mgr'))).toEqual(['Zoya Mirza', 'Emp Person']); // soonest start first
    expect(names(await queue('mgr', 'q=zoya'))).toEqual(['Zoya Mirza']);
    expect(names(await queue('mgr', 'team=Design'))).toEqual(['Zoya Mirza']);
    expect((await queue('mgr', 'scope=all')).body.total).toBe(3);
    expect((await queue('mgr', 'scope=all&status=APPROVED')).body.total).toBe(1);
    expect((await queue('mgr', 'type=SICK')).body.total).toBe(1);
    const second = (await queue('mgr', 'scope=all&pageSize=2&page=2')).body;
    expect(second).toMatchObject({ total: 3, page: 2 });
    expect(second.items).toHaveLength(1);
    expect((await queue('mgr', 'q=.*')).body.total).toBe(0); // search text is never treated as a pattern
  });

  it('shows who has it, how long, and whether it is late', async () => {
    await insertRequest({ stageSince: addDays(today, -10) });
    const [item] = (await queue('mgr')).body.items;
    expect(item.progress).toMatchObject({ sla: 'LATE', daysWaiting: 10, next: { id: 'mgr', name: 'Mgr Person' } });
  });

  it('bulk approval takes simple requests and skips the ones that need a look', async () => {
    const simple = await apply('emp', { fromDate: day(0), toDate: day(0) });
    const long = await apply('emp2', { fromDate: day(7), toDate: day(11), documentIds: [await uploadDoc('emp2')] });
    const res = await request(app).post('/api/approvals/bulk-approve').set(as('mgr')).send({ ids: [simple.body._id, long.body._id] });
    expect(res.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
    expect((await LeaveRequest.findById(long.body._id).lean())!.status).toBe('PENDING_MANAGER');
  });

  it('reject without a comment is blocked; with one the employee is told and the days come back', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await act('mgr', body._id, 'REJECT')).body.error.code).toBe('COMMENT_REQUIRED');
    expect((await act('mgr', body._id, 'REJECT', 'Release week')).status).toBe(200);
    expect(await kinds('emp')).toEqual(['REJECTED']);
    expect((await balance('emp', 'ANNUAL')).pending).toBe(0);
  });
});

describe('late requests', () => {
  useDatabase();
  it('planned leave whose start date passed undecided expires and releases the days', async () => {
    const r = await insertRequest({ fromDate: addDays(today, -1), toDate: addDays(today, 1) });
    expect(await sweepOverdue()).toMatchObject({ expired: 1 });
    expect((await LeaveRequest.findById(r._id).lean())!.status).toBe('EXPIRED');
    expect((await act('mgr', String(r._id), 'APPROVE')).status).toBe(409);
    expect(await kinds('emp')).toContain('EXPIRED');
    expect(await sweepOverdue()).toMatchObject({ expired: 0 }); // running it again changes nothing
  });

  it('sick leave applied for afterwards does not expire', async () => {
    await insertRequest({ leaveType: 'SICK', fromDate: addDays(today, -2), toDate: addDays(today, -2) });
    expect((await sweepOverdue()).expired).toBe(0);
  });

  it('the HOD cannot decide at the manager stage, until it is escalated and only as an explicit, audited override', async () => {
    const r = await insertRequest({ stageSince: addDays(today, -10) });
    const id = String(r._id);
    expect((await act('hod', id, 'APPROVE', 'ok', { override: true })).body.error.code).toBe('NOT_YOUR_APPROVAL');
    expect((await queue('hod')).body.total).toBe(0);

    expect(await sweepOverdue()).toMatchObject({ escalated: 1 });
    expect(await kinds('hod')).toEqual(['ESCALATION']);
    expect((await queue('hod')).body.items[0]).toMatchObject({ canOverride: true, myTurn: false });

    expect((await act('hod', id, 'APPROVE', 'ok')).body.error.code).toBe('NOT_YOUR_APPROVAL'); // must ask for it
    expect((await act('hod', id, 'APPROVE', '', { override: true })).body.error.code).toBe('COMMENT_REQUIRED');
    expect((await act('hod', id, 'APPROVE', 'Manager is away', { override: true })).body.status).toBe('APPROVED');
    expect(await AuditLog.findOne({ requestId: r._id, action: 'APPROVED' }).lean()).toMatchObject({ actorId: 'hod', meta: { override: true } });
  });

  it('reminders go to the current approver, at most once a day', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    const nudge = () => request(app).post(`/api/leaves/${body._id}/remind`).set(as('emp'));
    const both = await Promise.all([nudge(), nudge()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 429]);
    expect((await kinds('mgr')).filter((k) => k === 'REMINDER')).toHaveLength(1);
    expect((await request(app).post(`/api/leaves/${body._id}/remind`).set(as('mgr'))).status).toBe(404);
  });
});

describe('notifications', () => {
  useDatabase();
  it('each stage tells the right person', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(4), documentIds: [await uploadDoc('emp')] });
    expect(await kinds('mgr')).toEqual(['SUBMITTED']);
    expect(await kinds('hod')).toEqual([]);
    await act('mgr', body._id, 'APPROVE');
    expect(await kinds('hod')).toEqual(['SUBMITTED']);
    await act('hod', body._id, 'REQUEST_INFO', 'Who covers?');
    await request(app).post(`/api/leaves/${body._id}/respond`).set(as('emp')).send({ comment: 'Emp2 covers' });
    expect(await kinds('hod')).toEqual(['SUBMITTED', 'INFO']);
    await act('hod', body._id, 'APPROVE');
    expect(await kinds('emp')).toEqual(['APPROVED', 'INFO', 'APPROVED']);
  });

  it('counts unread, marks read, and keeps inboxes private', async () => {
    await apply('emp', { fromDate: day(0), toDate: day(0) });
    const inbox = await request(app).get('/api/notifications').set(as('mgr'));
    expect(inbox.body.unread).toBe(1);
    const ids = [inbox.body.items[0]._id];
    await request(app).post('/api/notifications/read').set(as('emp')).send({ ids }); // someone else's
    expect((await request(app).get('/api/notifications').set(as('mgr'))).body.unread).toBe(1);
    expect((await request(app).post('/api/notifications/read').set(as('mgr')).send({ ids })).body.unread).toBe(0);
  });

  it('respects email choices and records the delivery status in the audit log', async () => {
    await request(app).patch('/api/notifications/preferences').set(as('mgr')).send({ approvals: false });
    await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await Notification.findOne({ userId: 'mgr' }).lean())!.email!.status).toBe('OFF');
    const log = await request(app).get('/api/audit?action=EMAIL').set(as('hod'));
    expect(log.body.items[0].comment).toMatch(/turned off by the recipient/);
  });

  it('a policy change reaches everyone', async () => {
    await holiday(day(30));
    await request(app).put('/api/settings').set(as('sys')).send({ longLeaveThresholdDays: 4, cancelNoticeDays: 2 });
    expect(await kinds('emp')).toEqual(['POLICY']);
    expect(await kinds('sys')).toEqual([]);
  });
});
