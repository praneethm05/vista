import { z } from 'zod';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { notFound } from '../domain/errors.js';
import type { CurrentUser } from '../auth/user.js';
import { EMAIL_GROUPS } from '../mail/notifications.js';
import { renderEmail, type EmailContent } from '../mail/template.js';

export async function inbox(user: CurrentUser) {
  const [items, unread] = await Promise.all([
    Notification.find({ userId: user.id }).select('-email.content').sort({ createdAt: -1 }).limit(50).lean(),
    Notification.countDocuments({ userId: user.id, readAt: null }),
  ]);
  return { items, unread };
}

export async function markRead(user: CurrentUser, ids?: string[]) {
  await Notification.updateMany({ userId: user.id, readAt: null, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { readAt: new Date() } });
  return { unread: await Notification.countDocuments({ userId: user.id, readAt: null }) };
}

/** The email a demo account would have received. */
export async function emailPreview(user: CurrentUser, id: string) {
  const n = await Notification.findOne({ _id: id, userId: user.id }).lean().catch(() => null);
  if (!n?.email?.content) throw notFound('Email preview');
  return { subject: n.email.subject, html: renderEmail(n.email.content as EmailContent) };
}

const groups = Object.keys(EMAIL_GROUPS) as [string, ...string[]];
export const prefsSchema = z.partialRecord(z.enum(groups), z.boolean());
export const readSchema = z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(100).optional() });

export async function getPrefs(user: CurrentUser) {
  const doc = await User.findOne({ clerkId: user.id }).select('emailPrefs').lean();
  const saved = (doc?.emailPrefs ?? {}) as Record<string, boolean>;
  return Object.entries(EMAIL_GROUPS).map(([key, label]) => ({ key, label, email: saved[key] !== false }));
}

export async function setPrefs(user: CurrentUser, input: z.infer<typeof prefsSchema>) {
  const set = Object.fromEntries(Object.entries(input).map(([k, v]) => [`emailPrefs.${k}`, v]));
  if (Object.keys(set).length) await User.updateOne({ clerkId: user.id }, { $set: set });
  return getPrefs(user);
}
