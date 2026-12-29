import type { Role } from '../auth/user.js';

/**
 * The public demo. Its password is on the sign-in page, so anyone may be behind these accounts:
 *  - leave actions work (that is the demo) and are wiped by the nightly reset
 *  - company-wide changes (policy, people, holidays, departments, profile) are read-only
 *  - email addresses of real people are never sent to them
 */
export const DEMO_EMAIL = /(\+clerk_test@|@vista-demo\.com$)/i;
export const isDemoAddress = (email: string | null | undefined) => !!email && DEMO_EMAIL.test(email);

/** Local development can switch the read-only rule off with DEMO_WRITES=allow. */
export const demoWritesAllowed = () => process.env.DEMO_WRITES === 'allow';

const ANY_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
export const HIDDEN_EMAIL = 'hidden for privacy';
export const hideRealEmails = (text: string) => text.replace(ANY_EMAIL, (email) => (isDemoAddress(email) ? email : HIDDEN_EMAIL));

export const DEMO_LOGINS = [
  { key: 'sysadmin', firstName: 'Sam', lastName: 'Kurian', role: 'SYSADMIN', code: 'VST-0000', department: 'IT', jobTitle: 'IT Administrator' },
  { key: 'admin', firstName: 'Aditi', lastName: 'Rao', role: 'ADMIN', code: 'VST-0001', department: 'Leadership', jobTitle: 'Head of Engineering' },
  { key: 'manager', firstName: 'Meera', lastName: 'Menon', role: 'MANAGER', code: 'VST-0002', department: 'Engineering', jobTitle: 'Engineering Manager' },
  { key: 'employee', firstName: 'Arjun', lastName: 'Shetty', role: 'EMPLOYEE', code: 'VST-0003', department: 'Engineering', jobTitle: 'Software Engineer' },
] as const satisfies readonly { key: string; role: Role; [k: string]: string }[];

export const demoEmail = (key: string) => `${key}+clerk_test@vista-demo.com`;

/** What each demo profile looks like after a reset. */
export function demoProfile(d: (typeof DEMO_LOGINS)[number], ids: Record<string, string>) {
  const line = { sysadmin: [null, null], admin: [null, null], manager: [ids.admin, ids.admin], employee: [ids.manager, ids.admin] }[d.key];
  return {
    name: `${d.firstName} ${d.lastName}`, email: demoEmail(d.key), role: d.role, employeeCode: d.code, department: d.department,
    jobTitle: d.jobTitle, location: 'Bengaluru', phone: '', active: true, emailPrefs: {}, delegation: null, joinedOn: null, managerId: line[0], hodId: line[1],
  };
}
