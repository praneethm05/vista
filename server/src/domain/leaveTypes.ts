/**
 * Leave policy as data (Open/Closed): adding a leave type = adding a row, no code changes.
 * Inspired by Meesho's people-first policies (gender-neutral parental, wellness, pet adoption).
 */
export type LeaveTypeCode =
  | 'ANNUAL' | 'SICK' | 'CASUAL' | 'WELLNESS' | 'PARENTAL' | 'BEREAVEMENT' | 'PET'
  | 'COMPOFF' | 'RESTRICTED' | 'UNPAID';

export interface LeaveType {
  code: LeaveTypeCode;
  label: string;
  description: string;
  /** Working days per calendar year; null = no cap. */
  quota: number | null;
  /** Document needed even for short leave. */
  documentAlways: boolean;
  /** How many days back a request may start (sick leave is often applied after the fact). */
  backdateDays: number;
  /** Sensitive or a legal right: never auto-approved, never blocked by blackout dates, type hidden from colleagues. */
  protected?: boolean;
  /** Taken from salary; feeds the payroll export. */
  unpaid?: boolean;
}

export const LEAVE_TYPES: readonly LeaveType[] = [
  { code: 'ANNUAL', label: 'Earned leave', description: 'Planned time off, holidays and travel.', quota: 18, documentAlways: false, backdateDays: 0 },
  { code: 'SICK', label: 'Sick leave', description: 'When you are unwell. Can be applied up to 7 days after.', quota: 12, documentAlways: false, backdateDays: 7, protected: true },
  { code: 'CASUAL', label: 'Casual leave', description: 'Short personal errands and emergencies.', quota: 6, documentAlways: false, backdateDays: 0 },
  { code: 'WELLNESS', label: 'Wellness leave', description: 'Critical illness needing ongoing care. Medical proof required.', quota: null, documentAlways: true, backdateDays: 7, protected: true },
  { code: 'PARENTAL', label: 'Parental leave', description: 'Gender-neutral, for birth, adoption or surrogacy.', quota: 150, documentAlways: true, backdateDays: 0, protected: true },
  { code: 'BEREAVEMENT', label: 'Bereavement leave', description: 'Time to grieve the loss of someone close.', quota: 5, documentAlways: false, backdateDays: 3, protected: true },
  { code: 'PET', label: 'Pet adoption leave', description: 'Settle in your new family member.', quota: 2, documentAlways: false, backdateDays: 0 },
  { code: 'COMPOFF', label: 'Comp-off', description: 'Days earned by working on a holiday or weekend. HR adds them to your balance.', quota: 0, documentAlways: false, backdateDays: 0 },
  { code: 'RESTRICTED', label: 'Restricted holiday', description: 'Pick your own from the optional holidays in the calendar.', quota: 2, documentAlways: false, backdateDays: 0 },
  { code: 'UNPAID', label: 'Unpaid leave', description: 'When your paid leave has run out. These days are deducted from salary.', quota: null, documentAlways: false, backdateDays: 0, unpaid: true },
];

export const LEAVE_TYPE_CODES = LEAVE_TYPES.map((t) => t.code) as [LeaveTypeCode, ...LeaveTypeCode[]];

export function getLeaveType(code: LeaveTypeCode): LeaveType {
  const type = LEAVE_TYPES.find((t) => t.code === code);
  if (!type) throw new Error(`Unknown leave type ${code}`);
  return type;
}

/**
 * The assignment's strict rule: more than 3 consecutive days → documents + Manager AND HOD approval.
 * "Consecutive days" is the calendar span, weekends and holidays included: Thu → Mon is 5 days
 * even though it uses 3 days of leave. The Apply screen explains this whenever the two differ.
 */
export const LONG_LEAVE_THRESHOLD_DAYS = 3;

export function isLongLeave(calendarDayCount: number, threshold = LONG_LEAVE_THRESHOLD_DAYS): boolean {
  return calendarDayCount > threshold;
}

export function needsDocument(type: LeaveType, calendarDayCount: number, threshold = LONG_LEAVE_THRESHOLD_DAYS): boolean {
  return type.documentAlways || isLongLeave(calendarDayCount, threshold);
}
