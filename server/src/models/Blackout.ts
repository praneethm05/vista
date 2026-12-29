import { Schema, model } from 'mongoose';

/** Dates when planned leave is not possible, e.g. a release week. For one department, or everyone. */
const schema = new Schema({ from: { type: String, required: true }, to: { type: String, required: true }, name: { type: String, required: true }, department: { type: String, default: null } }, { timestamps: true });
export const Blackout = model('Blackout', schema);
