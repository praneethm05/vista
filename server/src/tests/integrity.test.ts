/** Holidays, overlap, balances and routing: the rules that decide whether a request is allowed. */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { act, app, apply, as, balance, day, fromToday, holiday, monday, people, preview, today, uploadDoc, useDatabase } from './helpers.js';
import { addDays, breakdown, parseDay } from '../domain/dates.js';
import { defaultHolidays } from '../domain/holidays.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { User } from '../models/User.js';

describe('working days', () => {
  const in2027 = new Map(defaultHolidays(2027).filter((h) => !h.location).map((h) => [h.date, h.name]));
  it('1 Jan and 26 Jan 2027 are holidays, not working days', () => {
    expect(breakdown(parseDay('2027-01-01'), parseDay('2027-01-01'), in2027)).toMatchObject({ working: 0, holidays: [{ name: "New Year's Day" }] });
    expect(breakdown(parseDay('2027-01-25'), parseDay('2027-01-27'), in2027)).toMatchObject({ working: 2, holidays: [{ date: '2027-01-26', name: 'Republic Day' }] });
  });
  it('splits a range over New Year between the two years', () => {
    // Wed 30 Dec 2026 to Tue 5 Jan 2027: 30, 31 | (1 Jan holiday) (2, 3 weekend) 4, 5
    expect(breakdown(parseDay('2026-12-30'), parseDay('2027-01-05'), in2027)).toMatchObject({ calendar: 7, working: 4, weekend: 2, byYear: [{ year: 2026, days: 2 }, { year: 2027, days: 2 }] });
  });
  it('handles a range over a month end', () => {
    expect(breakdown(parseDay('2027-01-29'), parseDay('2027-02-02'), in2027)).toMatchObject({ working: 3, weekend: 2 });
  });
  it('counts a holiday on a weekend once, as a weekend day', () => {
    expect(breakdown(parseDay('2027-08-14'), parseDay('2027-08-16'), in2027)).toMatchObject({ weekend: 2, holidays: [], working: 1 });
  });
});

describe('leave rules', () => {
  useDatabase();

  it('leaves holidays out of the balance and names them in the summary', async () => {
    await holiday(day(1), 'Republic Day');
    const p = await preview('emp', { fromDate: day(0), toDate: day(2) });
    expect(p.body.days).toMatchObject({ working: 2, holidays: [{ date: day(1), name: 'Republic Day' }] });
    expect((await apply('emp', { fromDate: day(0), toDate: day(2) })).body.workingDays).toBe(2);
  });

  it('applies a regional holiday only to that location', async () => {
    await holiday(day(1), 'Telangana Formation Day', 'Hyderabad');
    expect((await preview('emp', { fromDate: day(0), toDate: day(2) })).body.days.working).toBe(3);
  });

  it.each([
    ['weekend-only', 5, 6, /weekend/],
    ['holiday-only', 1, 1, /Republic Day/],
  ])('blocks a %s range with a clear message', async (_name, from, to, message) => {
    await holiday(day(1), 'Republic Day');
    const res = await apply('emp', { fromDate: day(from), toDate: day(to) });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'NO_WORKING_DAYS', message: expect.stringMatching(message) });
  });

  it('Earned leave in the past is blocked; sick leave inside its window is allowed, outside it is explained', async () => {
    const lastWorkday = (() => { let n = -1; while ([0, 6].includes(addDays(today, n).getUTCDay())) n--; return n; })();
    expect((await apply('emp', { fromDate: fromToday(lastWorkday), toDate: fromToday(lastWorkday) })).body.error.code).toBe('DATE_IN_PAST');
    expect((await apply('emp', { leaveType: 'SICK', fromDate: fromToday(lastWorkday), toDate: fromToday(lastWorkday) })).status).toBe(201);
    const tooOld = await apply('emp', { leaveType: 'SICK', fromDate: fromToday(-12), toDate: fromToday(-10) });
    expect(tooOld.body.error.message).toMatch(/at most 7 days ago/);
  });

  it('rejects dates that do not exist and an end before the start', async () => {
    expect((await apply('emp', { fromDate: '2027-02-30', toDate: '2027-02-30' })).status).toBe(400);
    expect((await preview('emp', { fromDate: day(2), toDate: day(0) })).status).toBe(400);
  });

  it.each(['pending', 'approved'])('blocks overlap with %s leave in the form and the API, naming the clash', async (state) => {
    const first = await apply('emp', { fromDate: day(1), toDate: day(2) });
    if (state === 'approved') await act('mgr', first.body._id, 'APPROVE');
    const p = await preview('emp', { fromDate: day(2), toDate: day(3) });
    expect(p.body.conflicts).toHaveLength(1);
    expect(p.body.problems[0].code).toBe('OVERLAP');
    const res = await apply('emp', { leaveType: 'SICK', fromDate: day(2), toDate: day(3) });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(state === 'approved' ? /approved/ : /waiting for the manager/);
  });

  it('pending days reserve balance; withdraw and reject release it; approval turns it into used', async () => {
    const a = await apply('emp', { leaveType: 'CASUAL', fromDate: day(0), toDate: day(1) });
    expect(await balance('emp', 'CASUAL')).toMatchObject({ pending: 2, used: 0, available: 4 });
    await request(app).post(`/api/leaves/${a.body._id}/cancel`).set(as('emp'));
    expect(await balance('emp', 'CASUAL')).toMatchObject({ pending: 0, available: 6 });
    const b = await apply('emp', { leaveType: 'CASUAL', fromDate: day(0), toDate: day(1) });
    await act('mgr', b.body._id, 'REJECT', 'Release week');
    expect(await balance('emp', 'CASUAL')).toMatchObject({ pending: 0, available: 6 });
    const c = await apply('emp', { leaveType: 'CASUAL', fromDate: day(0), toDate: day(1) });
    await act('mgr', c.body._id, 'APPROVE');
    expect(await balance('emp', 'CASUAL')).toMatchObject({ used: 2, pending: 0, available: 4 });
  });

  it('counts pending reservations when checking the balance', async () => {
    for (const n of [0, 7]) expect((await apply('emp', { leaveType: 'CASUAL', fromDate: day(n), toDate: day(n + 2) })).status).toBe(201);
    const res = await apply('emp', { leaveType: 'CASUAL', fromDate: day(14), toDate: day(14) });
    expect(res.body.error).toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
  });

  it('simultaneous requests cannot spend the same balance twice', async () => {
    const all = await Promise.all([0, 7, 14, 21].map((n) => apply('emp', { leaveType: 'CASUAL', fromDate: day(n), toDate: day(n + 2) })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(2);
    expect((await balance('emp', 'CASUAL')).available).toBe(0);
  });

  it('charges leave over New Year to each year', async () => {
    const y = today.getUTCFullYear() + 1;
    const res = await apply('emp', { fromDate: `${y}-12-29`, toDate: `${y + 1}-01-04`, documentIds: [await uploadDoc('emp')] });
    expect(res.status).toBe(201);
    const [a, b] = [await balance('emp', 'ANNUAL', y), await balance('emp', 'ANNUAL', y + 1)];
    expect(a.pending + b.pending).toBe(res.body.workingDays);
    expect(a.pending).toBeGreaterThan(0);
    expect(b.pending).toBeGreaterThan(0);
  });
});

describe('approval route', () => {
  useDatabase();
  it.each([
    ['exactly the limit', 0, 2, false],
    ['one day over the limit', 0, 3, true],
    ['3 working days across a weekend', 3, 7, true],
  ])('%s', async (_n, from, to, hod) => {
    const p = await preview('emp', { fromDate: day(from), toDate: day(to) });
    expect(p.body.requiresHod).toBe(hod);
    expect(p.body.route.map((r: { id: string }) => r.id)).toEqual(hod ? ['mgr', 'hod'] : ['mgr']);
    expect(p.body.routeReason).toMatch(hod ? /more than the limit of 3/ : /within the limit of 3/);
  });

  it('wellness leave always needs a document, whatever its length', async () => {
    expect((await preview('emp', { leaveType: 'WELLNESS', fromDate: day(0), toDate: day(0) })).body).toMatchObject({ documentNeeded: true, requiresHod: false });
  });

  it('backdated sick leave follows the same route rule', async () => {
    const p = await preview('emp', { leaveType: 'SICK', fromDate: fromToday(-6), toDate: fromToday(-1) });
    expect(p.body).toMatchObject({ requiresHod: true, documentNeeded: true });
    expect(p.body.problems).toEqual([]);
  });

  it("an admin's own leave goes to another admin, or the system admin, never to themselves", async () => {
    const first = await apply('hod', { fromDate: day(0), toDate: day(0) });
    expect(first.body.managerId).toBe('sys');
    expect((await act('hod', first.body._id, 'APPROVE')).body.error.code).toBe('SELF_APPROVAL');
    expect((await act('sys', first.body._id, 'APPROVE')).body.status).toBe('APPROVED');
    await User.create({ clerkId: 'hod2', name: 'Second Admin', email: 'hod2@x.com', role: 'ADMIN', employeeCode: 'VST-hod2' });
    expect((await apply('hod', { fromDate: day(1), toDate: day(1) })).body.managerId).toBe('hod2');
  });
});

describe('editing a pending request', () => {
  useDatabase();
  const edit = (id: string, body: object, who: keyof typeof people = 'emp') => request(app).put(`/api/leaves/${id}`).set(as(who)).send({ leaveType: 'ANNUAL', reason: 'New plan', ...body });

  it('longer dates switch the route to Manager + HOD, shorter dates switch it back', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(1) });
    const longer = await edit(body._id, { fromDate: day(0), toDate: day(4), documentIds: [await uploadDoc('emp')] });
    expect(longer.body).toMatchObject({ requiresHod: true, workingDays: 5, status: 'PENDING_MANAGER' });
    await act('mgr', body._id, 'APPROVE');
    const shorter = await edit(body._id, { fromDate: day(0), toDate: day(1) });
    expect(shorter.body).toMatchObject({ requiresHod: false, status: 'PENDING_MANAGER', stage: 'MANAGER' });
    expect((await balance('emp', 'ANNUAL')).pending).toBe(2);
    expect((await act('mgr', body._id, 'APPROVE')).body.status).toBe('APPROVED');
  });

  it('does not clash with itself, but still clashes with other leave', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(1) });
    await apply('emp', { fromDate: day(7), toDate: day(7) });
    expect((await edit(body._id, { fromDate: day(1), toDate: day(2) })).status).toBe(200);
    expect((await edit(body._id, { fromDate: day(7), toDate: day(7) })).body.error.code).toBe('OVERLAP');
  });

  it('is only for the owner and only while undecided', async () => {
    const { body } = await apply('emp', { fromDate: day(0), toDate: day(0) });
    expect((await edit(body._id, { fromDate: day(1), toDate: day(1) }, 'emp2')).status).toBe(404);
    expect((await edit(body._id, { fromDate: day(1), toDate: day(1) }, 'mgr')).status).toBe(404);
    await act('mgr', body._id, 'APPROVE');
    expect((await edit(body._id, { fromDate: day(1), toDate: day(1) })).body.error.code).toBe('NOT_EDITABLE');
    expect(monday).toEqual((await LeaveRequest.findById(body._id).lean())!.fromDate);
  });
});
