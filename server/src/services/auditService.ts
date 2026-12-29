import type { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { User } from '../models/User.js';
import type { CurrentUser } from '../auth/user.js';
import type { AuditQuery } from '../domain/schemas.js';
import { ACTION_LABELS, EMAIL_LABELS, ROLE_LABELS, STATUS_LABELS, actionLabel, readableChanges, type Change } from '../domain/auditLabels.js';
import { DEMO_EMAIL, isDemoAddress } from '../domain/demo.js';
import { ORG_TIME_ZONE, addDays, parseDay } from '../domain/dates.js';

interface AuditEntry {
  requestId?: Types.ObjectId | null;
  action: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  comment?: string;
  meta?: Record<string, unknown>;
}

type Actor = Pick<CurrentUser, 'id' | 'name'> & { role: string };
/** Actions Vista takes by itself: expiry, escalation, email. */
export const SYSTEM: Actor = { id: 'system', name: 'Vista', role: 'SYSTEM' };

export async function record(actor: Actor, entry: AuditEntry) {
  await AuditLog.create({
    ...entry,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
  });
}

/** One request's history, for the people involved in it. Email deliveries stay in the audit log. */
export async function timeline(requestId: Types.ObjectId | string) {
  const logs = await AuditLog.find({ requestId, action: { $ne: 'EMAIL' } }).sort({ at: 1 }).lean();
  return logs.map((l) => {
    const meta = (l.meta ?? {}) as Meta;
    return { ...l, meta: undefined, label: labelOf(l.action, meta), changes: meta.before ? readableChanges(meta.before, meta.after, () => '') : [] };
  });
}

interface Meta { before?: Record<string, unknown>; after?: Record<string, unknown>; target?: string; targetId?: string; override?: boolean; auto?: boolean; onBehalfOf?: string; to?: string; status?: string; subject?: string; employeeName?: string; managerName?: string; filename?: string }
const labelOf = (action: string, meta: Meta) => actionLabel(action) + (meta.override ? ' (HOD override)' : meta.auto ? ' automatically (low risk)' : meta.onBehalfOf ? ` for ${meta.onBehalfOf}` : '');

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function filterFor(viewer: CurrentUser, query: AuditQuery) {
  const and: Record<string, unknown>[] = [];
  // Email deliveries would drown everything else, so they show only when asked for.
  and.push(query.action ? { action: query.action } : { action: { $ne: 'EMAIL' } });
  if (query.requestId) and.push({ requestId: query.requestId });
  if (query.from) and.push({ at: { $gte: startOfOrgDay(query.from) } });
  if (query.to) and.push({ at: { $lt: startOfOrgDay(addDays(parseDay(query.to), 1).toISOString().slice(0, 10)) } });
  if (query.q) {
    // Names only: searching inside hidden reasons would give them away.
    const rx = new RegExp(escapeRegex(query.q), 'i');
    const requests = await LeaveRequest.find({ employeeName: rx }).select('_id').limit(1000).lean();
    and.push({ $or: [{ actorName: rx }, { 'meta.target': rx }, { 'meta.employeeName': rx }, { requestId: { $in: requests.map((r) => r._id) } }] });
  }
  if (isDemoAddress(viewer.email)) {
    // The demo login is public, so it only sees what demo people did.
    const demoIds = (await User.find({ email: DEMO_EMAIL }).select('clerkId').lean()).map((u) => u.clerkId);
    and.push({ actorId: { $in: [...demoIds, SYSTEM.id] } });
  }
  return { $and: and };
}

/** Midnight in the organisation's time zone, as an instant. */
function startOfOrgDay(day: string) {
  const utc = parseDay(day);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ORG_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(utc).map((p) => [p.type, Number(p.value)]));
  return new Date(2 * +utc - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
}

export interface AuditView {
  _id: string; at: Date; actorId: string | null; aboutId: string | null; actorName: string; actorRole: string; action: string; label: string;
  requestId: string | null; about: string; canOpen: boolean; from: string | null; to: string | null;
  comment: string; commentHidden: boolean; changes: Change[];
}

/**
 * Reasons, comments and file names can be medical. They are shown only to someone who is part of
 * that request (its employee or approvers); everyone else sees that something was written, not what.
 */
async function view(viewer: CurrentUser, logs: Awaited<ReturnType<typeof fetchLogs>>): Promise<AuditView[]> {
  const requests = await LeaveRequest.find({ _id: { $in: logs.map((l) => l.requestId).filter(Boolean) } }).select('employeeId employeeName managerId hodId').lean();
  const byId = new Map(requests.map((r) => [String(r._id), r]));
  const metas = logs.map((l) => (l.meta ?? {}) as Meta);
  const managerIds = metas.flatMap((m) => [m.before?.managerId, m.after?.managerId]).filter(Boolean) as string[];
  const targetIds = metas.map((m) => m.targetId).filter(Boolean) as string[];
  const names = new Map((await User.find({ clerkId: { $in: [...managerIds, ...targetIds] } }).select('clerkId name').lean()).map((u) => [u.clerkId, u.name]));

  return logs.map((l, i) => {
    const meta = metas[i];
    const request = l.requestId ? byId.get(String(l.requestId)) : undefined;
    const involved = !!request && [request.employeeId, request.managerId, request.hodId].includes(viewer.id);
    const personal = !!l.requestId || l.action.startsWith('TEAM_JOIN') || l.action === 'DOCUMENT_UPLOADED';
    const hide = personal && !involved && l.actorId !== viewer.id;
    // Older organisation entries stored role codes in the comment; the changes below say the same in words.
    const written = l.action === 'ORG_CHANGED' || l.action === 'PERSON_INVITED' ? '' : l.comment || meta.filename || '';
    const changes = readableChanges(meta.before, meta.after, (id) => names.get(id) ?? 'Former user')
      .map((c) => (hide && c.field === 'Reason' ? { ...c, before: 'Hidden', after: 'Hidden' } : c));
    return {
      _id: String(l._id), at: l.at, actorId: l.actorRole === 'SYSTEM' ? null : l.actorId, aboutId: request?.employeeId ?? meta.targetId ?? null, actorName: l.actorName, actorRole: l.actorRole, action: l.action, label: labelOf(l.action, meta),
      requestId: l.requestId ? String(l.requestId) : null,
      about: request?.employeeName ?? meta.target ?? (meta.targetId ? names.get(meta.targetId) : undefined) ?? meta.employeeName ?? meta.managerName ?? '',
      canOpen: involved,
      from: l.fromStatus ? STATUS_LABELS[l.fromStatus] ?? null : null,
      to: l.toStatus ? STATUS_LABELS[l.toStatus] ?? null : null,
      comment: l.action === 'EMAIL' ? `To ${meta.to}: ${meta.subject}. ${EMAIL_LABELS[meta.status ?? 'NONE']}.` : hide ? '' : written,
      commentHidden: hide && !!written && l.action !== 'EMAIL',
      changes,
    };
  });
}

const fetchLogs = (filter: Record<string, unknown>, skip: number, limit: number) =>
  AuditLog.find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(limit).lean();

export async function search(viewer: CurrentUser, query: AuditQuery) {
  const filter = await filterFor(viewer, query);
  const [logs, total] = await Promise.all([fetchLogs(filter, (query.page - 1) * query.pageSize, query.pageSize), AuditLog.countDocuments(filter)]);
  return {
    items: await view(viewer, logs), total, page: query.page, pageSize: query.pageSize,
    actions: Object.entries(ACTION_LABELS).map(([code, label]) => ({ code, label })),
  };
}

const EXPORT_LIMIT = 5000;
const stamp = new Intl.DateTimeFormat('en-GB', { timeZone: ORG_TIME_ZONE, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
/** Quoted, and never starting with a character a spreadsheet would run as a formula. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

/** Rows to a CSV file that opens correctly in Excel. */
export const csv = (rows: string[][]) => '\uFEFF' + rows.map((l) => l.map(cell).join(',')).join('\r\n');

export async function exportCsv(viewer: CurrentUser, query: AuditQuery) {
  const rows = await view(viewer, await fetchLogs(await filterFor(viewer, query), 0, EXPORT_LIMIT));
  await record(viewer, { action: 'AUDIT_EXPORTED' });
  const header = ['When', 'Who', 'Role', 'What', 'About', 'Status before', 'Status after', 'Changes', 'Comment'];
  const lines = rows.map((r) => [
    stamp.format(r.at), r.actorName, ROLE_LABELS[r.actorRole] ?? '', r.label, r.about, r.from ?? '', r.to ?? '',
    r.changes.map((c) => `${c.field}: ${c.before || 'none'} → ${c.after || 'none'}`).join('; '), r.commentHidden ? 'Hidden' : r.comment,
  ]);
  return csv([header, ...lines]);
}
