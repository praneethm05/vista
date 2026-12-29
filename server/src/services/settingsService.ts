import { z } from 'zod';
import { Settings } from '../models/Settings.js';
import { LEAVE_TYPES, LEAVE_TYPE_CODES } from '../domain/leaveTypes.js';
import type { CurrentUser } from '../auth/user.js';
import { record } from './auditService.js';
import { policyChanged } from '../mail/notifications.js';

export interface Policy {
  longLeaveThresholdDays: number;
  cancelNoticeDays: number;
  approvalSlaDays: number;
  quotas: Record<string, number | null>;
  monthlyAccrual: string[];
  carryForward: Record<string, number>;
  carryExpiryMonth: number;
  autoApproveMaxDays: number;
}

const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 15_000;
let cached: { policy: Policy; until: number } | null = null;
export const forgetPolicy = () => { cached = null; };

/** Effective policy = code defaults overridden by what the sysadmin saved. */
export async function getPolicy(): Promise<Policy> {
  if (cached && cached.until > Date.now()) return cached.policy;
  const doc = await Settings.findById('org').lean();
  const saved = (doc?.quotas ?? {}) as Record<string, number>;
  const quotas: Record<string, number | null> = {};
  for (const t of LEAVE_TYPES) quotas[t.code] = t.quota === null ? null : (saved[t.code] ?? t.quota);
  const policy = {
    longLeaveThresholdDays: doc?.longLeaveThresholdDays ?? 3,
    cancelNoticeDays: doc?.cancelNoticeDays ?? 2,
    approvalSlaDays: doc?.approvalSlaDays ?? 2,
    quotas,
    monthlyAccrual: [...(doc?.monthlyAccrual ?? [])],
    carryForward: { ...((doc?.carryForward ?? {}) as Record<string, number>) },
    carryExpiryMonth: doc?.carryExpiryMonth ?? 3,
    autoApproveMaxDays: doc?.autoApproveMaxDays ?? 0,
  };
  cached = { policy, until: Date.now() + CACHE_MS };
  return policy;
}

export const settingsSchema = z.object({
  longLeaveThresholdDays: z.coerce.number().int().min(1, 'At least 1 day.').max(30, 'At most 30 days.'),
  cancelNoticeDays: z.coerce.number().int().min(0, 'Cannot be negative.').max(60, 'At most 60 days.'),
  approvalSlaDays: z.coerce.number().int().min(1, 'At least 1 day.').max(30, 'At most 30 days.').optional(),
  quotas: z
    .record(z.string(), z.coerce.number().int().min(0, 'Quota cannot be negative.').max(365, 'At most 365 days.'))
    .refine((q) => Object.keys(q).every((k) => (LEAVE_TYPE_CODES as string[]).includes(k)), 'Unknown leave type.')
    .default({}),
  monthlyAccrual: z.array(z.enum(LEAVE_TYPE_CODES)).optional(),
  carryForward: z.partialRecord(z.enum(LEAVE_TYPE_CODES), z.coerce.number().min(0).max(365)).optional(),
  carryExpiryMonth: z.coerce.number().int().min(1).max(12).optional(),
  autoApproveMaxDays: z.coerce.number().min(0).max(5, 'At most 5 days.').optional(),
});

/**
 * Existing balances: quotas apply to the whole current year at once, because balances are calculated
 * from requests. Lowering a quota never cancels approved leave; a balance can go below zero, and then
 * nothing new can be submitted or approved for that type.
 */
export async function updatePolicy(user: CurrentUser, input: z.infer<typeof settingsSchema>) {
  const before = await getPolicy();
  const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  await Settings.updateOne({ _id: 'org' }, { $set: { ...set, updatedBy: user.name, updatedById: user.id } }, { upsert: true });
  forgetPolicy();
  const after = await getPolicy();
  await record(user, { action: 'SETTINGS_UPDATED', meta: { before, after } });
  await policyChanged(user.id);
  return after;
}
