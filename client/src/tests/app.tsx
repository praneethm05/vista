import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import App from '../App';
import type { Me, Permission, Role } from '../lib/types';
import { session } from './clerk';

const PERMISSIONS: Record<Role, string[]> = {
  EMPLOYEE: ['leave.apply'],
  MANAGER: ['leave.apply', 'approvals.decide', 'team.manage', 'dashboard.view'],
  ADMIN: ['leave.apply', 'approvals.decide', 'dashboard.view', 'people.manage', 'holidays.manage', 'reports.view', 'audit.view'],
  SYSADMIN: ['approvals.decide', 'dashboard.view', 'people.manage', 'people.grantAdmin', 'holidays.manage', 'reports.view', 'audit.view', 'policy.manage'],
};
const YEAR = new Date().getFullYear();
export const BALANCES = [{ code: 'ANNUAL', label: 'Earned leave', quota: 18, total: 18, used: 4, pending: 2, available: 12 }, { code: 'SICK', label: 'Sick leave', quota: 12, total: 12, used: 0, pending: 0, available: 12 }];

export function meAs(role: Role, over: Partial<Me> = {}): Me {
  return {
    id: 'me', name: 'Asha Pillai', email: 'asha@corp.test', role, department: 'Engineering', employeeCode: 'V-1', jobTitle: '', phone: '', location: 'Bengaluru',
    managerId: role === 'EMPLOYEE' || role === 'MANAGER' ? 'boss' : null, hodId: null, balances: BALANCES, holidays: [], year: YEAR, permissions: PERMISSIONS[role] as Permission[], demo: false, readOnly: false, ...over,
  } as Me;
}

type Reply = unknown | ((body: never, url: URL) => unknown);
export class Failure { status: number; code: string; message: string; constructor(status: number, code: string, message: string) { this.status = status; this.code = code; this.message = message; } }
const RULES = {
  types: [
    { code: 'ANNUAL', label: 'Earned leave', description: 'Planned time off.', backdateDays: 0, documentAlways: false, protected: false },
    { code: 'SICK', label: 'Sick leave', description: 'Illness.', backdateDays: 30, documentAlways: false, protected: true },
  ],
  longLeaveThresholdDays: 3, cancelNoticeDays: 2, approvalSlaDays: 2, timeZone: 'Asia/Kolkata', policyInWords: [],
};

let person = 0;
/** Starts the whole app at an address, with a pretend server. Keys look like "POST /leaves". */
export function start(path: string, me: Me, replies: Record<string, Reply> = {}) {
  session.userId = `me-${++person}`; // a new person each time, so nothing cached is carried over
  const calls: { key: string; body: unknown }[] = [];
  const all: Record<string, Reply> = { 'GET /me': me, 'GET /notifications': { items: [], unread: 0 }, 'GET /leave-types': RULES, 'GET /holidays': [], 'GET /blackouts': [], 'GET /leaves/mine': [], ...replies };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://vista.test');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api', '')}`;
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ key, body });
    const found = all[key];
    const reply = typeof found === 'function' ? found(body as never, url) : found;
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (reply instanceof Failure) return json(reply.status, { error: { code: reply.code, message: reply.message } });
    return reply === undefined ? json(404, { error: { code: 'NOT_FOUND', message: `Nothing at ${key}` } }) : json(200, reply);
  }));
  const place = { now: '' };
  const Where = () => { const l = useLocation(); place.now = l.pathname + l.search; return null; };
  render(<MemoryRouter initialEntries={[path]}><App /><Where /></MemoryRouter>);
  return { calls, place, sent: (key: string) => calls.filter((c) => c.key === key).map((c) => c.body) };
}
