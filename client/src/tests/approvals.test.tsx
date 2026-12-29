import { expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addDays, todayIso } from '../lib/format';
import { BALANCES, Failure, meAs, start } from './app';

const from = addDays(todayIso(), 10);
const item = (over: object = {}) => ({
  _id: 'r1', employeeId: 'emp', employeeName: 'Kiran Joshi', department: 'Engineering', leaveType: 'ANNUAL', fromDate: from, toDate: from, calendarDays: 1, workingDays: 1, halfDay: null, holidays: [], reason: 'Trip', documentIds: [], requiresHod: false,
  status: 'PENDING_MANAGER', createdAt: new Date().toISOString(), handover: null, myTurn: true, onBehalfOf: null, canOverride: false, quickApprove: true,
  progress: { next: { id: 'me', name: 'Asha Pillai' }, approvers: [{ id: 'mgr', name: 'Ravi Kumar' }], daysWaiting: 0, expectedBy: null, sla: 'ON_TRACK', remindAgainAt: null },
  insights: { balance: BALANCES[0], balanceAfterApproval: 11, teamClashes: [], coverage: { level: 'HIGH', text: '3 of 5 people would be off.', off: 3, team: 5, suggestion: { from: addDays(from, 7), to: addDays(from, 7) } } }, ...over,
});
const detail = (over: object = {}) => ({ request: item(over), timeline: [], documents: [] });
const queue = (items: object[]) => ({ items, total: items.length, page: 1, pageSize: 20, teams: ['Engineering'], waiting: items.length });

test.each([['Reject', /Say why, so the employee/], ['Ask a question', /Write what you need to know/]])('%s needs a comment', async (button, message) => {
  const user = userEvent.setup();
  const app = start('/approvals/r1', meAs('MANAGER'), { 'GET /approvals/r1': detail(), 'POST /approvals/r1/actions': {} });
  await user.click(await screen.findByRole('button', { name: button }));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(app.sent('POST /approvals/r1/actions')).toEqual([]);
  await user.type(screen.getByLabelText('Comment'), 'Release week');
  await user.click(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(app.sent('POST /approvals/r1/actions')).toEqual([{ action: button === 'Reject' ? 'REJECT' : 'REQUEST_INFO', comment: 'Release week', override: false }]));
});

test('the coverage risk is shown in words, with other dates one click away', async () => {
  const user = userEvent.setup();
  start('/approvals/r1', meAs('MANAGER'), { 'GET /approvals/r1': detail() });
  expect(await screen.findByText('3 of 5 people would be off.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Suggest these dates' }));
  expect((screen.getByLabelText('Comment') as HTMLTextAreaElement).value).toMatch(/Could you take .* instead/);
});

test('stepping in for a late manager is a visible override and needs a reason', async () => {
  const user = userEvent.setup();
  const app = start('/approvals/r1', meAs('ADMIN'), { 'GET /approvals/r1': detail({ myTurn: false, canOverride: true }), 'POST /approvals/r1/actions': {} });
  expect(await screen.findByText(/Ravi Kumar did not decide in time/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText(/Say why you are stepping in/)).toBeInTheDocument();
  await user.type(screen.getByLabelText(/^Comment/), 'Manager is away');
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(app.sent('POST /approvals/r1/actions')).toEqual([{ action: 'APPROVE', comment: 'Manager is away', override: true }]));
});

test('no decision buttons when it is not your turn', async () => {
  start('/approvals/r1', meAs('ADMIN'), { 'GET /approvals/r1': detail({ myTurn: false }) });
  expect((await screen.findAllByText('Kiran Joshi')).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
});

test('bulk approve offers only simple requests, asks once and reports what was skipped', async () => {
  const user = userEvent.setup();
  const app = start('/approvals', meAs('MANAGER'), {
    'GET /approvals': queue([item(), item({ _id: 'r2', employeeName: 'Dev Shah', quickApprove: false })]),
    'POST /approvals/bulk-approve': { results: [{ id: 'r1', ok: false, employeeName: 'Kiran Joshi', message: 'Balance changed.' }] },
  });
  expect(await screen.findByRole('checkbox', { name: 'Select Kiran Joshi' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Select Dev Shah' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Select them' }));
  await user.click(screen.getByRole('button', { name: /Approve selected/ }));
  expect(app.sent('POST /approvals/bulk-approve')).toEqual([]);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText('Kiran Joshi: Balance changed.')).toBeInTheDocument();
  expect(app.sent('POST /approvals/bulk-approve')).toEqual([{ ids: ['r1'] }]);
});

test('filters go to the server and into the address', async () => {
  const user = userEvent.setup();
  const app = start('/approvals', meAs('MANAGER'), { 'GET /approvals': queue([]) });
  await user.selectOptions(await screen.findByLabelText('Leave type'), 'SICK');
  await waitFor(() => expect(app.place.now).toBe('/approvals?type=SICK'));
  expect(await screen.findByText('No request matches')).toBeInTheDocument();
});

test('a request that is not yours reads as not found', async () => {
  start('/approvals/zzz', meAs('MANAGER'), { 'GET /approvals/zzz': new Failure(404, 'NOT_FOUND', 'Not found.') });
  expect(await screen.findByRole('heading', { name: 'We can’t find this' })).toBeInTheDocument();
});
