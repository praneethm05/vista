import { Schema, model } from 'mongoose';

/** A public holiday, for everyone (location null) or for one work location. */
const holidaySchema = new Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    name: { type: String, required: true },
    /** Restricted (optional) holidays are working days unless you take one of your restricted-holiday days. */
    optional: { type: Boolean, default: false },
    location: { type: String, default: null },
  },
  { timestamps: true },
);
holidaySchema.index({ date: 1, location: 1 }, { unique: true });

export const Holiday = model('Holiday', holidaySchema);
