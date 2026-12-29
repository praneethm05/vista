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
    quotas: { type: Map, of: Number, default: {} },
    updatedBy: { type: String, default: '' },
    updatedById: { type: String, default: '' },
  },
  { timestamps: true },
);

export const Settings = model('Settings', settingsSchema);
