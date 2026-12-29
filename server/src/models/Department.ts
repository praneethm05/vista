import { Schema, model } from 'mongoose';

/** Departments that exist even while nobody is in them yet. minPresent = people needed on a working day (0 = no rule). */
const departmentSchema = new Schema({ name: { type: String, required: true, unique: true }, minPresent: { type: Number, default: 0 } }, { timestamps: true });

export const Department = model('Department', departmentSchema);
