import { expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addDays, addMonths, longDay, todayIso, weekdayIndex } from '../lib/format';
import { meAs, start } from './app';

const monday = (() => { let d = `${addMonths(todayIso().slice(0, 7), 1)}-08`; while (weekdayIndex(d) !== 0) d = addDays(d, 1); return d; })();
const good = (over: object = {}) => ({
  days: { calendar: 2, working: 2, weekend: 0, holidays: [], byYear: {} }, conflicts: [], balances: [{ year: Number(monday.slice(0, 4)), needed: 2, available: 12, after: 10 }],
  requiresHod: false, routeReason: 'One approval is enough.', documentNeeded: false, documentReason: '', route: [{ id: 'boss', name: 'Ravi Kumar' }], problems: [], ...over,
});
const submit = () => screen.getByRole('button', { name: 'Submit request' });
const summary = () => within(screen.getByRole('complementary', { name: 'Summary' }));

test('says what is missing until the form can be sent, then sends exactly what was chosen', async () => {
  const user = userEvent.setup();
  const app = start(`/apply?from=${monday}&to=${addDays(monday, 1)}`, meAs('EMPLOYEE'), { 'POST /leaves/preview': good(), 'POST /leaves': { _id: 'abc', status: 'PENDING_MANAGER' } });
  await summary0();
  expect(submit()).toBeDisabled();
  expect(submit()).toHaveAccessibleDescription(/Add a reason/);
  await user.type(screen.getByLabelText(/^Reason/), 'Family wedding');
  await waitFor(() => expect(submit()).toBeEnabled());
  expect(summary().getByText('12 now, 10 after this')).toBeInTheDocument();
  await user.click(submit());
  await waitFor(() => expect(app.place.now).toBe('/leaves/abc'));
  expect(app.sent('POST /leaves')).toEqual([{ leaveType: 'ANNUAL', fromDate: monday, toDate: addDays(monday, 1), halfDay: null, reason: 'Family wedding', documentIds: [] }]);

  async function summary0() { await screen.findByText('One approval is enough.'); }
});

test.each([
  ['overlap', 'You already have leave on these dates: 5 Feb.'], ['weekend', 'These dates fall on a weekend, so no leave is needed.'], ['balance', 'You have 1 day left and this needs 2.'],
])('a range with a problem (%s) cannot be sent and shows no deduction', async (code, message) => {
  const user = userEvent.setup();
  const app = start(`/apply?from=${monday}&to=${addDays(monday, 1)}`, meAs('EMPLOYEE'), { 'POST /leaves/preview': good({ problems: [{ code, message }] }) });
  await user.type(await screen.findByLabelText(/^Reason/), 'Family wedding');
  expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  expect(submit()).toBeDisabled();
  expect(summary().queryByText(/after this/)).not.toBeInTheDocument();
  expect(app.sent('POST /leaves')).toEqual([]);
});

test('the calendar works with the mouse: first click starts, second ends', async () => {
  const user = userEvent.setup();
  const app = start('/apply', meAs('EMPLOYEE'), { 'POST /leaves/preview': good() });
  await user.click(await screen.findByRole('button', { name: 'Next month' }));
  await user.click(screen.getByRole('button', { name: new RegExp(`^${longDay(monday)}`) }));
  await user.click(screen.getByRole('button', { name: new RegExp(`^${longDay(addDays(monday, 2))}`) }));
  await waitFor(() => expect(app.sent('POST /leaves/preview')).toContainEqual(expect.objectContaining({ fromDate: monday, toDate: addDays(monday, 2) })));
});

test('the calendar works with the keyboard and names holidays', async () => {
  const user = userEvent.setup();
  start(`/apply?from=${monday}`, meAs('EMPLOYEE'), { 'POST /leaves/preview': good(), 'GET /holidays': (_: never, url: URL) => (url.searchParams.get('year') === monday.slice(0, 4) ? [{ _id: 'h', date: addDays(monday, 1), name: 'Test Day', location: null, optional: false }] : []) });
  (await screen.findByRole('button', { name: new RegExp(`^${longDay(monday)}`) })).focus();
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toHaveAccessibleName(/holiday, Test Day/);
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toHaveAccessibleName(new RegExp(`^${longDay(addDays(monday, 8))}`));
});

test('Cancel asks first when something was typed, and goes straight back when not', async () => {
  const user = userEvent.setup();
  const app = start('/apply', meAs('EMPLOYEE'));
  await user.type(await screen.findByLabelText(/^Reason/), 'Trip');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(app.place.now).toBe('/apply');
  await user.clear(screen.getByLabelText(/^Reason/));
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(app.place.now).toBe('/leave'));
});
