import { Schema, model } from 'mongoose';

/** Organisation-wide policy, editable by the system admin. A single document with _id "org". */
const settingsSchema = new Schema(
  {
    _id: { type: String, default: 'org' },
    longLeaveThresholdDays: { type: Number, default: 3 },
    cancelNoticeDays: { type: Number, default: 2 },
    /** Working days an approver has before a request counts as late. */
    approvalSlaDays: { type: Number, default: 2 },
    /** Years whose default holidays were already added, so deleting one does not bring it back. */
    holidayYears: { type: [Number], default: [] },
    /** Leave types earned month by month instead of all on 1 January. */
    monthlyAccrual: { type: [String], default: [] },
    /** Most unused days that move into the next year, per leave type. */
    carryForward: { type: Map, of: Number, default: {} },
    /** Carried days lapse at the end of this month (3 = 31 March). */
    carryExpiryMonth: { type: Number, default: 3 },
    /** Low-risk requests up to this many days are approved automatically; 0 = off. */
    autoApproveMaxDays: { type: Number, default: 0 },
    quotas: { type: Map, of: Number, default: {} },
    updatedBy: { type: String, default: '' },
    updatedById: { type: String, default: '' },
  },
  { timestamps: true },
);

export const Settings = model('Settings', settingsSchema);
