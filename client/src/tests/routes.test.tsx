import { expect, test } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { peopleFromCsv, parseCsv } from '../lib/csv';
import type { Role } from '../lib/types';
import { Failure, meAs, start } from './app';

const DENIED: Record<Role, string[]> = {
  EMPLOYEE: ['/dashboard', '/requests', '/approvals', '/team', '/people', '/reports', '/audit', '/settings'],
  MANAGER: ['/people', '/reports', '/audit', '/settings'],
  ADMIN: ['/team', '/settings'],
  SYSADMIN: ['/leave', '/apply', '/team'],
};
test.each(Object.entries(DENIED).flatMap(([role, paths]) => paths.map((p) => [role, p] as [Role, string])))('%s gets an explanation at %s, not a silent redirect', async (role, path) => {
  const app = start(path, meAs(role));
  expect(await screen.findByRole('heading', { name: 'You don’t have access to this page' })).toBeInTheDocument();
  expect(app.place.now).toBe(path);
});

test.each<Role>(['EMPLOYEE', 'MANAGER', 'ADMIN', 'SYSADMIN'])('%s gets a not-found page with a way back', async (role) => {
  start('/does-not-exist', meAs(role));
  expect(await screen.findByRole('heading', { name: 'This page doesn’t exist' })).toBeInTheDocument();
  expect(document.querySelector('main a[href]')).toBeInTheDocument();
});

test('people without a manager are sent to choose one', async () => {
  const app = start('/apply', meAs('EMPLOYEE', { managerId: null }), { 'GET /team/join-request': null });
  await waitFor(() => expect(app.place.now).toBe('/'));
  expect(await screen.findByRole('heading', { name: 'Join your team' })).toBeInTheDocument();
});

test('a deactivated account is told so', async () => {
  start('/', meAs('EMPLOYEE'), { 'GET /me': new Failure(403, 'ACCOUNT_DEACTIVATED', 'Your account has been deactivated.') });
  expect(await screen.findByText('Your account is deactivated')).toBeInTheDocument();
});

test('a balance opens its explanation, and it closes again', async () => {
  const user = userEvent.setup();
  const app = start('/leave', meAs('EMPLOYEE'), { [`GET /balances/ANNUAL/ledger`]: { balance: { code: 'ANNUAL', label: 'Earned leave', quota: 18, total: 18, used: 4, pending: 2, available: 12 }, year: new Date().getFullYear(), entries: [{ date: '2026-01-01', label: 'Yearly entitlement', detail: '', days: 18, kind: 'GRANT', requestId: null, left: 18 }], next: ['You earn nothing more this year.'] } });
  await user.click(await screen.findByRole('button', { name: /Earned leave: 12 days left/ }));
  expect(await screen.findByText('Yearly entitlement')).toBeInTheDocument();
  expect(app.place.now).toContain('panel=ledger');
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(app.place.now).toBe('/leave'));
});

test('CSV: quotes, commas inside, semicolons, any column order', () => {
  expect(parseCsv('a,"b, ""c""",d\r\n\r\n1,2,3')).toEqual([['a', 'b, "c"', 'd'], ['1', '2', '3']]);
  expect(peopleFromCsv('\uFEFFWork email;Full name;Team\nx@y.test;Asha P;Ops\n')).toEqual([{ name: 'Asha P', email: 'x@y.test', role: '', managerEmail: '', department: 'Ops', jobTitle: '' }]);
  expect(() => peopleFromCsv('foo,bar\n1,2')).toThrow(/headings Name and Email/);
});
