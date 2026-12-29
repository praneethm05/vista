import type { Role } from '../auth/user.js';

/**
 * Who may do what, as data. Routes enforce this table (requirePermission) and the
 * "Roles & permissions" screen shows the same table, so the two cannot disagree.
 */
export const PERMISSIONS = {
  'leave.apply': { label: 'Apply for own leave', roles: ['EMPLOYEE', 'MANAGER', 'ADMIN'] },
  'approvals.decide': { label: 'Decide leave requests assigned to them', roles: ['MANAGER', 'ADMIN', 'SYSADMIN'] },
  'team.manage': { label: 'Accept or decline people joining their team', roles: ['MANAGER'] },
  'dashboard.view': { label: 'See the team or company dashboard', roles: ['MANAGER', 'ADMIN', 'SYSADMIN'] },
  'people.manage': { label: 'Manage people, teams and invitations', roles: ['ADMIN', 'SYSADMIN'] },
  'people.grantAdmin': { label: 'Give or remove the Admin (HOD) role', roles: ['SYSADMIN'] },
  'holidays.manage': { label: 'Edit the holiday calendar', roles: ['ADMIN', 'SYSADMIN'] },
  'policy.manage': { label: 'Change leave policy and quotas', roles: ['SYSADMIN'] },
  'reports.view': { label: 'See reports, payroll export and month closing', roles: ['ADMIN', 'SYSADMIN'] },
  'audit.view': { label: 'See and export the audit log', roles: ['ADMIN', 'SYSADMIN'] },
} as const satisfies Record<string, { label: string; roles: readonly Role[] }>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission) => (PERMISSIONS[permission].roles as readonly Role[]).includes(role);

export const permissionsOf = (role: Role) => (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
