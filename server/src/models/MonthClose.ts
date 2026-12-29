import { Schema, model } from 'mongoose';

/** Someone in HR signed off a month after going through its checklist. */
const schema = new Schema({ _id: { type: String, match: /^\d{4}-\d{2}$/ }, byName: { type: String, required: true }, openItems: { type: Number, default: 0 } }, { timestamps: true });
export const MonthClose = model('MonthClose', schema);
