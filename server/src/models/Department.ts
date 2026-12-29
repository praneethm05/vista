import { Schema, model } from 'mongoose';

/** Departments that exist even while nobody is in them yet. */
const departmentSchema = new Schema({ name: { type: String, required: true, unique: true } }, { timestamps: true });

export const Department = model('Department', departmentSchema);
