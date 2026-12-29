import { Schema, model } from 'mongoose';

/**
 * Vista's own user directory. Clerk proves *who* you are; this decides *what* you are
 * (role, team, approvers). New sign-ups start as employees without a team.
 */
const userSchema = new Schema(
  {
    clerkId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, index: true },
    role: { type: String, enum: ['EMPLOYEE', 'MANAGER', 'ADMIN', 'SYSADMIN'], default: 'EMPLOYEE' },
    employeeCode: { type: String, required: true, unique: true },
    department: { type: String, default: 'Unassigned' },
    jobTitle: { type: String, default: '' },
    phone: { type: String, default: '' },
    location: { type: String, default: '' },
    managerId: { type: String, default: null, index: true },
    hodId: { type: String, default: null },
    /** Deactivated people cannot sign in; their history stays. */
    active: { type: Boolean, default: true },
    /** Email on/off per notification group. In-app notifications are always on. */
    emailPrefs: { type: Map, of: Boolean, default: {} },
  },
  { timestamps: true },
);

export const User = model('User', userSchema);
