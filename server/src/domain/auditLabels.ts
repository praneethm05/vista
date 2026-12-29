import { LEAVE_TYPES } from './leaveTypes.js';

/** Plain-language names for everything the audit log can contain. No raw codes reach the screen. */
export const ACTION_LABELS: Record<string, string> = {
  SUBMITTED: 'Applied for leave',
  EDITED: 'Edited the request',
  APPROVED_BY_MANAGER: 'Approved and sent to the HOD',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  INFO_REQUESTED: 'Asked for more information',
  INFO_PROVIDED: 'Provided more information',
  CANCELLED: 'Withdrew the request',
  WITHDRAWN: 'Took back approved leave',
  REMINDER_SENT: 'Sent a reminder',
  ESCALATED: 'Escalated to the HOD',
  EXPIRED: 'Expired without a decision',
  DOCUMENT_UPLOADED: 'Uploaded a document',
  DOCUMENT_VIEWED: 'Opened a document',
  TEAM_JOIN_REQUESTED: 'Asked to join a team',
  TEAM_JOIN_ACCEPTED: 'Accepted a team member',
  TEAM_JOIN_REJECTED: 'Declined a team request',
  PROFILE_UPDATED: 'Updated their profile',
  PERSON_INVITED: 'Added a person',
  INVITE_CANCELLED: 'Cancelled an invitation',
  ORG_CHANGED: 'Changed a person’s place in the organisation',
  ROLE_CHANGED: 'Changed a person’s role',
  PERSON_DEACTIVATED: 'Deactivated a person',
  PERSON_REACTIVATED: 'Reactivated a person',
  DEPARTMENT_ADDED: 'Added a department',
  DEPARTMENT_RENAMED: 'Renamed a department',
  DEPARTMENT_REMOVED: 'Removed a department',
  SETTINGS_UPDATED: 'Changed the leave policy',
  HOLIDAY_ADDED: 'Added a holiday',
  HOLIDAY_CHANGED: 'Changed a holiday',
  HOLIDAY_REMOVED: 'Removed a holiday',
  AUDIT_EXPORTED: 'Exported the audit log',
  EMAIL: 'Email notification',
  BALANCE_ADJUSTED: 'Adjusted a balance',
  DELEGATION_SET: 'Chose someone to decide in their place',
  DELEGATION_ENDED: 'Ended a delegation',
  HANDOVER_SAVED: 'Updated the handover',
  DOCUMENT_VERIFIED: 'Checked a document',
  BLACKOUT_ADDED: 'Blocked dates for leave',
  BLACKOUT_REMOVED: 'Unblocked dates for leave',
  STAFFING_CHANGED: 'Changed the minimum staffing',
  MONTH_CLOSED: 'Signed off a month',
  REPORT_EXPORTED: 'Exported a report',
};
export const actionLabel = (code: string) => ACTION_LABELS[code] ?? 'Other activity';

export const STATUS_LABELS: Record<string, string> = {
  PENDING_MANAGER: 'With manager', PENDING_HOD: 'With HOD', INFO_REQUESTED: 'Info needed',
  APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled', EXPIRED: 'Expired',
};
export const ROLE_LABELS: Record<string, string> = {
  EMPLOYEE: 'Employee', MANAGER: 'Manager', ADMIN: 'Admin (HOD)', SYSADMIN: 'System admin', SYSTEM: 'Automatic',
};
export const EMAIL_LABELS: Record<string, string> = {
  SENT: 'Sent', FAILED: 'Failed to send', PREVIEW: 'Preview only (demo address)', OFF: 'Not sent: turned off by the recipient',
  NOT_CONFIGURED: 'Not sent: email is not set up', NONE: 'No email',
};

const FIELD_LABELS: Record<string, string> = {
  longLeaveThresholdDays: 'Second approval after (consecutive days)', cancelNoticeDays: 'Take back approved leave until (days before)',
  approvalSlaDays: 'Time to decide (working days)', role: 'Role', managerId: 'Reports to', department: 'Department', active: 'Account',
  leaveType: 'Leave type', dates: 'Dates', workingDays: 'Working days', approval: 'Approval', reason: 'Reason', documents: 'Documents',
  carryExpiryMonth: 'Carried days expire after month', autoApproveMaxDays: 'Approve automatically up to (days)', monthlyAccrual: 'Earned monthly',
  joinedOn: 'Joining date', minPresent: 'People needed', days: 'Days', kind: 'Reason type', from: 'From', to: 'To', halfDay: 'Half day', optional: 'Restricted holiday',
  date: 'Date', name: 'Name', location: 'Location',
};
const typeLabel = (code: string) => LEAVE_TYPES.find((t) => t.code === code)?.label ?? code;

export interface Change { field: string; before: string; after: string }

/** Turns the stored before/after objects into readable rows, only for what actually changed. */
export function readableChanges(before: Record<string, unknown> = {}, after: Record<string, unknown> = {}, nameOf: (id: string) => string): Change[] {
  const flat = (o: Record<string, unknown>) => {
    const { quotas, carryForward, ...rest } = o;
    return { ...rest, ...Object.fromEntries(Object.entries((carryForward ?? {}) as object).map(([k, v]) => [`carry:${k}`, v])), ...Object.fromEntries(Object.entries((quotas ?? {}) as object).map(([k, v]) => [`quota:${k}`, v])) } as Record<string, unknown>;
  };
  const show = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return key === 'location' ? 'Everyone' : 'None';
    if (key === 'role') return ROLE_LABELS[String(v)] ?? String(v);
    if (key === 'leaveType') return typeLabel(String(v));
    if (key === 'managerId') return nameOf(String(v));
    if (Array.isArray(v)) return v.map((x) => typeLabel(String(x))).join(', ') || 'None';
    if (key === 'kind') return { COMP_OFF: 'Comp-off earned', ENCASHMENT: 'Encashed', CORRECTION: 'Correction' }[String(v)] ?? String(v);
    if (key === 'halfDay') return v === 'FIRST' ? 'Morning' : 'Afternoon';
    if (key === 'optional') return v ? 'Yes' : 'No';
    if (key === 'active') return v ? 'Active' : 'Deactivated';
    return String(v);
  };
  const a = flat(before), b = flat(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => (k.startsWith('quota:') || k.startsWith('carry:') || FIELD_LABELS[k]) && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null))
    .map((k) => ({
      field: k.startsWith('quota:') ? `${typeLabel(k.slice(6))} quota (days a year)` : k.startsWith('carry:') ? `${typeLabel(k.slice(6))} carried forward (most days)` : FIELD_LABELS[k],
      before: k in a ? show(k, a[k]) : '', after: k in b ? show(k, b[k]) : '',
    }));
}
