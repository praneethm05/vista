import { Schema, model, type InferSchemaType, Types } from 'mongoose';
import { LEAVE_TYPE_CODES } from '../domain/leaveTypes.js';

const STATUSES = ['PENDING_MANAGER', 'PENDING_HOD', 'INFO_REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'];

const leaveRequestSchema = new Schema(
  {
    employeeId: { type: String, required: true },
    employeeName: { type: String, required: true },
    employeeEmail: { type: String, default: '' },
    department: { type: String, default: '' },
    // Approvers are copied from the employee's profile at submit time,
    // so a later org change doesn't silently move in-flight requests.
    managerId: { type: String, required: true },
    hodId: { type: String, required: true },
    leaveType: { type: String, enum: LEAVE_TYPE_CODES, required: true },
    fromDate: { type: Date, required: true },
    toDate: { type: Date, required: true },
    calendarDays: { type: Number, required: true },
    workingDays: { type: Number, required: true },
    reason: { type: String, required: true },
    documentIds: [{ type: Types.ObjectId, ref: 'Document' }],
    requiresHod: { type: Boolean, required: true },
    status: { type: String, enum: STATUSES, required: true },
    stage: { type: String, enum: ['MANAGER', 'HOD'], required: true },
    /** Latest approver comment, shown on the employee's list. Full history lives in AuditLog. */
    lastComment: { type: String, default: '' },
    /** Only for a single day: which half is off. */
    halfDay: { type: String, enum: ['FIRST', 'SECOND', null], default: null },
    /** Who covers and what they need to know. */
    handover: { type: { _id: false, coverId: String, coverName: String, items: [{ _id: false, text: String, done: Boolean }] }, default: null },
    /** Working days per calendar year, for leave that crosses New Year. Older requests don't have it. */
    yearSplit: { type: [{ _id: false, year: Number, days: Number }], default: [] },
    /** Weekday holidays inside the range when it was submitted. */
    holidays: { type: [{ _id: false, date: String, name: String }], default: [] },
    /** When the request reached the person it is waiting for now; drives waiting time and SLA. */
    stageSince: { type: Date, default: () => new Date() },
    escalatedAt: { type: Date, default: null },
    lastReminderAt: { type: Date, default: null },
    /** Optimistic-locking counter: every state change must match the version it read. */
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);

leaveRequestSchema.index({ employeeId: 1, fromDate: -1 });
leaveRequestSchema.index({ managerId: 1, status: 1 });
leaveRequestSchema.index({ status: 1, fromDate: 1 });
leaveRequestSchema.index({ hodId: 1, status: 1 });

type Fields = InferSchemaType<typeof leaveRequestSchema>;
/** A plain (lean) leave request. */
export type LeaveRequestDoc = Omit<Fields, 'yearSplit' | 'holidays' | 'documentIds' | 'handover'> & {
  _id: Types.ObjectId;
  documentIds: Types.ObjectId[];
  yearSplit: { year: number; days: number }[];
  holidays: { date: string; name: string }[];
  handover?: { coverId: string; coverName: string; items: { text: string; done: boolean }[] } | null;
};
export const LeaveRequest = model('LeaveRequest', leaveRequestSchema);
