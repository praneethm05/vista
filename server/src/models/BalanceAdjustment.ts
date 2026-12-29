import { Schema, model } from 'mongoose';

/** A change to someone's balance made by a person, always with a reason: comp-off earned, encashment, a correction. */
const schema = new Schema(
  {
    userId: { type: String, required: true },
    leaveType: { type: String, required: true },
    year: { type: Number, required: true },
    /** Positive adds days, negative takes them away. */
    days: { type: Number, required: true },
    kind: { type: String, enum: ['COMP_OFF', 'ENCASHMENT', 'CORRECTION'], required: true },
    reason: { type: String, required: true },
    byId: { type: String, required: true },
    byName: { type: String, required: true },
  },
  { timestamps: true },
);
schema.index({ userId: 1, year: 1 });
export const BalanceAdjustment = model('BalanceAdjustment', schema);
