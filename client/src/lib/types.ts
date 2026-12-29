export type Role = 'EMPLOYEE' | 'MANAGER' | 'ADMIN' | 'SYSADMIN';
export type Status = 'PENDING_MANAGER' | 'PENDING_HOD' | 'INFO_REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
export type Permission = 'leave.apply' | 'approvals.decide' | 'team.manage' | 'dashboard.view' | 'people.manage' | 'people.grantAdmin' | 'holidays.manage' | 'policy.manage' | 'reports.view' | 'audit.view';
export type HalfDay = 'FIRST' | 'SECOND' | null;

export interface Balance { code: string; label: string; quota: number | null; total: number | null; used: number; pending: number; available: number | null }
export interface DayName { date: string; name: string }
export interface Me {
  id: string; name: string; email: string; role: Role; department: string; employeeCode: string; jobTitle: string; phone: string; location: string;
  managerId: string | null; hodId: string | null; avatarSeed: string; balances: Balance[]; holidays: DayName[]; year: number; permissions: Permission[]; demo: boolean; readOnly: boolean;
}
export interface LeaveType { code: string; label: string; description: string; quota: number | null; documentAlways: boolean; backdateDays: number; protected?: boolean; unpaid?: boolean }
export interface LeaveTypes { types: LeaveType[]; longLeaveThresholdDays: number; cancelNoticeDays: number; approvalSlaDays: number; timeZone: string; policyInWords: string[] }

export interface PersonRef { id: string; name: string; role: string }
export interface Progress { approvers: PersonRef[]; next: PersonRef | null; daysWaiting: number; expectedBy: string | null; sla: 'ON_TRACK' | 'DUE_TODAY' | 'LATE' | null; escalated: boolean; remindAgainAt: string | null }
export interface Coverage { level: 'LOW' | 'MEDIUM' | 'HIGH'; text: string; off: number; team: number; suggestion: { from: string; to: string } | null }
export interface Handover { coverId: string; coverName: string; items: { text: string; done: boolean }[] }
export interface LeaveRequest {
  _id: string; employeeId: string; employeeName: string; employeeEmail: string; department: string; managerId: string; hodId: string;
  leaveType: string; fromDate: string; toDate: string; calendarDays: number; workingDays: number; halfDay?: HalfDay; holidays?: DayName[];
  reason: string; documentIds: string[]; requiresHod: boolean; status: Status; stage: 'MANAGER' | 'HOD';
  lastComment: string; createdAt: string; updatedAt: string; progress: Progress; handover?: Handover | null;
}
export interface QueueItem extends LeaveRequest {
  insights: { balance: Balance | null; balanceAfterApproval: number | null; teamClashes: { _id: string; employeeName: string; fromDate: string; toDate: string; status: Status }[]; coverage: Coverage };
  myTurn: boolean; canOverride: boolean; quickApprove: boolean; onBehalfOf: string | null;
}
export interface Queue { items: QueueItem[]; total: number; page: number; pageSize: number; teams: string[]; waiting: number }
export interface Preview {
  days: { calendar: number; working: number; weekend: number; holidays: DayName[]; byYear: { year: number; days: number }[] };
  conflicts: { _id: string; fromDate: string; toDate: string; status: Status; leaveType: string }[];
  balances: { year: number; needed: number; available: number | null; after: number | null }[];
  requiresHod: boolean; routeReason: string; documentNeeded: boolean; documentReason: string | null; route: PersonRef[]; problems: { code: string; message: string }[];
}
export interface Change { field: string; before: string; after: string }
export interface TimelineEntry { _id: string; requestId?: string; actorName: string; actorRole: string; action: string; label: string; comment: string; at: string; changes: Change[] }
export interface AuditRow { _id: string; at: string; actorId: string | null; aboutId: string | null; actorName: string; actorRole: string; action: string; label: string; requestId: string | null; about: string; canOpen: boolean; from: string | null; to: string | null; comment: string; commentHidden: boolean; changes: Change[] }
export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

export interface Person { id: string; name: string; email: string; role: Role; department: string; employeeCode: string; jobTitle: string; phone: string; location: string; managerId: string | null; hodId: string | null; active?: boolean; managerName?: string | null }
export interface Lead { id: string; name: string; role: Role; department: string }
export interface ManagerOption { id: string; name: string; email: string; employeeCode: string; department: string }
export interface TeamRequest { _id: string; employeeId: string; employeeName: string; employeeEmail: string; managerId: string; message: string; status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN'; decisionComment: string; createdAt: string }
export interface DocMeta { _id: string; filename: string; mimeType: string; size: number; verifiedBy?: string | null; verifiedAt?: string | null }
export interface Detail<R = LeaveRequest> { request: R; timeline: TimelineEntry[]; documents: DocMeta[] }

export interface Profile {
  id: string; name: string; role: Role; jobTitle: string; department: string; location: string; employeeCode: string; active: boolean; email: string; phone: string; joinedOn: string | null;
  manager: PersonRef | null; hod: PersonRef | null; reports: { id: string; name: string }[]; offNow: boolean; upcoming: { from: string; to: string }[]; full: boolean; canAdjust: boolean;
  history: { _id: string; label: string; from: string; to: string; workingDays: number; status: Status; canOpen: boolean }[]; balances: Balance[];
}
export interface Ledger { balance: Balance; year: number; next: string[]; entries: { date: string; label: string; detail: string; days: number; kind: string; requestId?: string; left: number | null }[] }
export interface CalendarDay { date: string; weekend: boolean; holiday: string | null; blackout: string | null; off: number; level: 'LOW' | 'MEDIUM' | 'HIGH' | null; short: { name: string; present: number; need: number }[] }
export interface CalendarPerson { id: string; name: string; department: string; location: string; leaves: { from: string; to: string; halfDay: HalfDay; approved: boolean; leaveType: string | null; requestId: string | null }[] }
export interface TeamCalendar { month: string; days: CalendarDay[]; people: CalendarPerson[]; departments: string[]; locations: string[] }
export interface Holiday { _id: string; date: string; name: string; location: string | null; optional?: boolean }
export interface Blackout { _id: string; from: string; to: string; name: string; department: string | null }
export interface Notice { _id: string; kind: string; title: string; body: string; link: string; readAt: string | null; createdAt: string; email: { status: 'SENT' | 'FAILED' | 'PREVIEW' | 'OFF' | 'NOT_CONFIGURED' | 'NONE'; subject: string } }
export interface Inbox { items: Notice[]; unread: number }
export interface Policy { longLeaveThresholdDays: number; cancelNoticeDays: number; approvalSlaDays: number; quotas: Record<string, number | null>; monthlyAccrual: string[]; carryForward: Record<string, number>; carryExpiryMonth: number; autoApproveMaxDays: number }
