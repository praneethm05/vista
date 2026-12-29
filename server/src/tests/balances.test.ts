/** How balances are earned, carried, adjusted and explained, and deciding in someone else's place. */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { act, app, apply, as, balance, day, fromToday, holiday, insertRequest, monday, people, person, preview, useDatabase, type Who } from './helpers.js';
import { AuditLog } from '../models/AuditLog.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Notification } from '../models/Notification.js';
import { balancesFrom, type Facts } from '../services/balanceService.js';
import { getPolicy, type Policy } from '../services/settingsService.js';

const get = (who: Who, path: string) => request(app).get(`/api${path}`).set(as(who));
const send = (who: Who, method: 'post' | 'put' | 'delete', path: string, body: object = {}) => request(app)[method](`/api${path}`).set(as(who)).send(body);
const year = monday.getUTCFullYear();

describe('balance rules', () => {
  useDatabase();
  const facts = (over: Partial<Facts> = {}): Facts => ({ requests: [], adjustments: [], joinedOn: null, since: '2025-01-01', ...over });
  const annual = async (over: Partial<Policy>, f: Facts, asOf: string) => balancesFrom(f, { ...(await getPolicy()), ...over }, 2027, new Date(`${asOf}T00:00:00Z`)).find((b) => b.code === 'ANNUAL')!;
  const taken = (from: string, days: number, y = Number(from.slice(0, 4))) => ({ _id: from, employeeId: 'emp', leaveType: 'ANNUAL', status: 'APPROVED', workingDays: days, yearSplit: [{ year: y, days }], fromDate: new Date(from), toDate: new Date(from) });

  it('gives the full quota on 1 January by default, and pro-rata to people who join mid-year', async () => {
    expect((await annual({}, facts(), '2027-01-01')).available).toBe(18);
    expect((await annual({}, facts({ joinedOn: '2027-07-10', since: '2027-07-10' }), '2027-08-01')).available).toBe(9);
    expect((await annual({}, facts({ joinedOn: '2028-02-01' }), '2027-08-01')).available).toBe(0);
  });

  it('earns monthly when set, reaching exactly the quota by December', async () => {
    const on = { monthlyAccrual: ['ANNUAL'] };
    expect((await annual(on, facts(), '2027-01-15')).available).toBe(1.5);
    expect((await annual(on, facts(), '2027-06-15')).available).toBe(9);
    expect((await annual(on, facts(), '2027-12-31')).available).toBe(18);
  });

  it('carries unused days up to the cap; what is not used in time lapses', async () => {
    const on = { carryForward: { ANNUAL: 5 }, carryExpiryMonth: 3 };
    expect((await annual(on, facts(), '2027-02-01')).available).toBe(23);
    expect((await annual(on, facts(), '2027-04-01')).available).toBe(18);
    // 2 days taken in February come out of the carried ones first, so only 3 lapse
    expect((await annual(on, facts({ requests: [taken('2027-02-03', 2)] }), '2027-04-01')).available).toBe(18);
    // only 1 day was left last year
    expect((await annual(on, facts({ requests: [taken('2026-06-01', 17)] }), '2027-02-01')).available).toBe(19);
    // someone who joined this year has nothing to carry
    expect((await annual(on, facts({ joinedOn: '2027-01-01', since: '2027-01-01' }), '2027-02-01')).available).toBe(18);
  });

  it('the ledger explains the balance line by line and adds up to it', async () => {
    await send('hod', 'post', '/balances/adjust', { userIds: ['emp'], leaveType: 'ANNUAL', year, days: 2, kind: 'CORRECTION', reason: 'Missed from last system' });
    await apply('emp', { fromDate: day(0), toDate: day(1) });
    const res = await get('emp', `/balances/ANNUAL/ledger?year=${year}`);
    expect(res.body.entries.map((e: { kind: string }) => e.kind).sort()).toEqual(['ADJUSTMENT', 'CREDIT', 'RESERVED']);
    expect(res.body.entries.at(-1).left).toBe(res.body.balance.available);
    expect(res.body.next.join(' ')).toMatch(/do not move into/);
    expect((await get('mgr', `/balances/ANNUAL/ledger?year=${year}&person=emp`)).status).toBe(200);
    expect((await get('emp2', `/balances/ANNUAL/ledger?year=${year}&person=emp`)).status).toBe(404);
  });

  it('half a day costs half; two halves share a date, the same half twice does not', async () => {
    const am = { fromDate: day(0), toDate: day(0), halfDay: 'FIRST' };
    expect((await apply('emp', am)).body.workingDays).toBe(0.5);
    expect((await apply('emp', am)).body.error.code).toBe('OVERLAP');
    expect((await apply('emp', { ...am, halfDay: 'SECOND' })).status).toBe(201);
    expect((await balance('emp', 'ANNUAL')).pending).toBe(1);
    expect((await apply('emp', { fromDate: day(1), toDate: day(2), halfDay: 'FIRST' })).status).toBe(400);
  });

  it('comp-off can be used only after HR credits it; encashing cannot go below zero', async () => {
    const compOff = { leaveType: 'COMPOFF', fromDate: day(0), toDate: day(0) };
    expect((await apply('emp', compOff)).body.error.code).toBe('INSUFFICIENT_BALANCE');
    await send('hod', 'post', '/balances/adjust', { userIds: ['emp', 'emp2'], leaveType: 'COMPOFF', year, days: 1, kind: 'COMP_OFF', reason: 'Release weekend' });
    expect((await apply('emp', compOff)).status).toBe(201);
    expect((await balance('emp2', 'COMPOFF')).available).toBe(1);
    const encash = (days: number) => send('hod', 'post', '/balances/adjust', { userIds: ['emp'], leaveType: 'ANNUAL', year, days, kind: 'ENCASHMENT', reason: 'Yearly encashment' });
    expect((await encash(-19)).body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await encash(-3)).status).toBe(200);
    expect((await balance('emp', 'ANNUAL')).available).toBe(15);
    expect((await send('hod', 'post', '/balances/adjust', { userIds: ['hod'], leaveType: 'ANNUAL', year, days: 5, kind: 'CORRECTION', reason: 'For me' })).status).toBe(403);
  });

  it('a restricted holiday is a normal working day until someone chooses it', async () => {
    await holiday(day(1), 'Onam');
    await (await import('../models/Holiday.js')).Holiday.updateOne({ date: day(1) }, { $set: { optional: true } });
    expect((await preview('emp', { fromDate: day(0), toDate: day(2) })).body.days.working).toBe(3);
    expect((await apply('emp', { leaveType: 'RESTRICTED', fromDate: day(1), toDate: day(1) })).status).toBe(201);
    const wrong = await apply('emp', { leaveType: 'RESTRICTED', fromDate: day(3), toDate: day(3) });
    expect(wrong.body.error).toMatchObject({ code: 'NOT_RESTRICTED_HOLIDAY', message: expect.stringContaining('Onam') });
  });

  it('blocked dates stop planned leave but never sick leave, and only for that department', async () => {
    await send('hod', 'post', '/blackouts', { from: day(0), to: day(4), name: 'Release week', department: 'Eng' });
    expect((await apply('emp', { fromDate: day(1), toDate: day(1) })).body.error).toMatchObject({ code: 'BLACKOUT', message: expect.stringContaining('Release week') });
    expect((await apply('emp', { leaveType: 'SICK', fromDate: day(1), toDate: day(1) })).status).toBe(201);
    const design = { ...people.emp2, department: 'Design' };
    expect((await apply(design, { fromDate: day(1), toDate: day(1) })).status).toBe(201);
  });
});

describe('delegation', () => {
  useDatabase();
  const delegate = (over: object = {}) => send('mgr', 'put', '/me/delegation', { toId: 'mgr2', from: fromToday(0), to: fromToday(5), ...over });

  it('lets the delegate see and decide, and records on whose behalf', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await act('mgr2', body._id, 'APPROVE')).status).toBe(404);
    expect((await delegate()).body.current).toMatchObject({ name: 'Mgr2 Person' });
    const queue = await get('mgr2', '/approvals');
    expect(queue.body.items[0]).toMatchObject({ myTurn: true, onBehalfOf: 'Mgr Person' });
    expect((await get('mgr2', `/approvals/${body._id}`)).status).toBe(200);
    expect((await act('mgr2', body._id, 'APPROVE')).body.status).toBe('APPROVED');
    expect(await AuditLog.findOne({ action: 'APPROVED' }).lean()).toMatchObject({ actorId: 'mgr2', meta: { onBehalfOf: 'Mgr Person' } });
  });

  it('works only inside its dates and stops when ended', async () => {
    await insertRequest();
    await delegate({ from: fromToday(2) });
    expect((await get('mgr2', '/approvals')).body.total).toBe(0);
    await delegate();
    expect((await get('mgr2', '/approvals')).body.total).toBe(1);
    await send('mgr', 'delete', '/me/delegation');
    expect((await get('mgr2', '/approvals')).body.total).toBe(0);
  });

  it('never lets someone decide their own leave, or hands power to a plain employee', async () => {
    await insertRequest({ employeeId: 'mgr2', employeeName: 'Mgr2 Person', managerId: 'mgr' });
    await delegate();
    const own = (await LeaveRequest.findOne({ employeeId: 'mgr2' }).lean())!;
    expect((await act('mgr2', String(own._id), 'APPROVE')).body.error.code).toBe('SELF_APPROVAL');
    expect((await delegate({ toId: 'emp2' })).body.error.code).toBe('INVALID_DELEGATE');
  });

  it('new requests are announced to both', async () => {
    await delegate();
    await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await Notification.find({ kind: 'SUBMITTED' }).lean()).map((n) => n.userId).sort()).toEqual(['mgr', 'mgr2']);
  });
});
