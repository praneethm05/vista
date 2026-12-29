// src/createApp.ts
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { clerkMiddleware } from "@clerk/express";

// src/auth/requireAuth.ts
import { clerkClient, getAuth } from "@clerk/express";

// src/domain/errors.ts
var AppError = class extends Error {
  constructor(code, status, message, fields) {
    super(message);
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
  code;
  status;
  fields;
};
var notFound = (what = "Leave request") => new AppError("NOT_FOUND", 404, `${what} not found.`);

// src/models/User.ts
import { Schema, model } from "mongoose";
var userSchema = new Schema(
  {
    clerkId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, index: true },
    role: { type: String, enum: ["EMPLOYEE", "MANAGER", "ADMIN", "SYSADMIN"], default: "EMPLOYEE" },
    employeeCode: { type: String, required: true, unique: true },
    department: { type: String, default: "Unassigned" },
    jobTitle: { type: String, default: "" },
    phone: { type: String, default: "" },
    location: { type: String, default: "" },
    managerId: { type: String, default: null, index: true },
    hodId: { type: String, default: null },
    /** Deactivated people cannot sign in; their history stays. */
    /** First working day; quotas for that year are pro-rata. Empty = here all year. */
    joinedOn: { type: String, default: null },
    /** While they are away, someone else may decide in their place. */
    delegation: { type: { _id: false, toId: String, from: String, to: String }, default: null },
    active: { type: Boolean, default: true },
    /** Email on/off per notification group. In-app notifications are always on. */
    emailPrefs: { type: Map, of: Boolean, default: {} }
  },
  { timestamps: true }
);
var User = model("User", userSchema);

// src/services/inviteService.ts
import { z as z2 } from "zod";

// src/models/Invite.ts
import { Schema as Schema2, model as model2 } from "mongoose";
var inviteSchema = new Schema2(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    role: { type: String, enum: ["EMPLOYEE", "MANAGER", "ADMIN"], default: "EMPLOYEE" },
    managerId: { type: String, default: null },
    department: { type: String, default: "Unassigned" },
    jobTitle: { type: String, default: "" },
    invitedBy: { type: String, required: true },
    claimedBy: { type: String, default: null },
    claimedAt: { type: Date, default: null }
  },
  { timestamps: true }
);
inviteSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { claimedBy: null } });
var Invite = model2("Invite", inviteSchema);

// src/models/AuditLog.ts
import { Schema as Schema3, model as model3 } from "mongoose";
var auditLogSchema = new Schema3({
  requestId: { type: Schema3.Types.ObjectId, ref: "LeaveRequest", index: true },
  actorId: { type: String, required: true },
  actorName: { type: String, required: true },
  actorRole: { type: String, required: true },
  action: { type: String, required: true },
  fromStatus: { type: String, default: null },
  toStatus: { type: String, default: null },
  comment: { type: String, default: "" },
  meta: { type: Schema3.Types.Mixed, default: {} },
  at: { type: Date, default: () => /* @__PURE__ */ new Date() }
});
auditLogSchema.index({ requestId: 1, at: 1 });
auditLogSchema.index({ at: -1 });
var AuditLog = model3("AuditLog", auditLogSchema);

// src/models/LeaveRequest.ts
import { Schema as Schema4, model as model4, Types } from "mongoose";

// src/domain/leaveTypes.ts
var LEAVE_TYPES = [
  { code: "ANNUAL", label: "Earned leave", description: "Planned time off, holidays and travel.", quota: 18, documentAlways: false, backdateDays: 0 },
  { code: "SICK", label: "Sick leave", description: "When you are unwell. Can be applied up to 7 days after.", quota: 12, documentAlways: false, backdateDays: 7, protected: true },
  { code: "CASUAL", label: "Casual leave", description: "Short personal errands and emergencies.", quota: 6, documentAlways: false, backdateDays: 0 },
  { code: "WELLNESS", label: "Wellness leave", description: "Critical illness needing ongoing care. Medical proof required.", quota: null, documentAlways: true, backdateDays: 7, protected: true },
  { code: "PARENTAL", label: "Parental leave", description: "Gender-neutral, for birth, adoption or surrogacy.", quota: 150, documentAlways: true, backdateDays: 0, protected: true },
  { code: "BEREAVEMENT", label: "Bereavement leave", description: "Time to grieve the loss of someone close.", quota: 5, documentAlways: false, backdateDays: 3, protected: true },
  { code: "PET", label: "Pet adoption leave", description: "Settle in your new family member.", quota: 2, documentAlways: false, backdateDays: 0 },
  { code: "COMPOFF", label: "Comp-off", description: "Days earned by working on a holiday or weekend. HR adds them to your balance.", quota: 0, documentAlways: false, backdateDays: 0 },
  { code: "RESTRICTED", label: "Restricted holiday", description: "Pick your own from the optional holidays in the calendar.", quota: 2, documentAlways: false, backdateDays: 0 },
  { code: "UNPAID", label: "Unpaid leave", description: "When your paid leave has run out. These days are deducted from salary.", quota: null, documentAlways: false, backdateDays: 0, unpaid: true }
];
var LEAVE_TYPE_CODES = LEAVE_TYPES.map((t) => t.code);
function getLeaveType(code) {
  const type = LEAVE_TYPES.find((t) => t.code === code);
  if (!type) throw new Error(`Unknown leave type ${code}`);
  return type;
}
var LONG_LEAVE_THRESHOLD_DAYS = 3;
function isLongLeave(calendarDayCount, threshold = LONG_LEAVE_THRESHOLD_DAYS) {
  return calendarDayCount > threshold;
}
function needsDocument(type, calendarDayCount, threshold = LONG_LEAVE_THRESHOLD_DAYS) {
  return type.documentAlways || isLongLeave(calendarDayCount, threshold);
}

// src/models/LeaveRequest.ts
var STATUSES = ["PENDING_MANAGER", "PENDING_HOD", "INFO_REQUESTED", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED"];
var leaveRequestSchema = new Schema4(
  {
    employeeId: { type: String, required: true },
    employeeName: { type: String, required: true },
    employeeEmail: { type: String, default: "" },
    department: { type: String, default: "" },
    // Approvers are copied from the employee's profile at submit time,
    // so a later org change doesn't silently move in-flight requests.
    managerId: { type: String, required: true },
    hodId: { type: String, required: true },
    leaveType: { type: String, enum: LEAVE_TYPE_CODES, required: true },
    fromDate: { type: Date, required: true },
    toDate: { type: Date, required: true },
    calendarDays: { type: Number, required: true },
    workingDays: { type: Number, required: true },
    reason: { type: String, required: true },
    documentIds: [{ type: Types.ObjectId, ref: "Document" }],
    requiresHod: { type: Boolean, required: true },
    status: { type: String, enum: STATUSES, required: true },
    stage: { type: String, enum: ["MANAGER", "HOD"], required: true },
    /** Latest approver comment, shown on the employee's list. Full history lives in AuditLog. */
    lastComment: { type: String, default: "" },
    /** Only for a single day: which half is off. */
    halfDay: { type: String, enum: ["FIRST", "SECOND", null], default: null },
    /** Who covers and what they need to know. */
    handover: { type: { _id: false, coverId: String, coverName: String, items: [{ _id: false, text: String, done: Boolean }] }, default: null },
    /** Working days per calendar year, for leave that crosses New Year. Older requests don't have it. */
    yearSplit: { type: [{ _id: false, year: Number, days: Number }], default: [] },
    /** Weekday holidays inside the range when it was submitted. */
    holidays: { type: [{ _id: false, date: String, name: String }], default: [] },
    /** When the request reached the person it is waiting for now; drives waiting time and SLA. */
    stageSince: { type: Date, default: () => /* @__PURE__ */ new Date() },
    escalatedAt: { type: Date, default: null },
    lastReminderAt: { type: Date, default: null },
    /** Optimistic-locking counter: every state change must match the version it read. */
    version: { type: Number, default: 0 }
  },
  { timestamps: true }
);
leaveRequestSchema.index({ employeeId: 1, fromDate: -1 });
leaveRequestSchema.index({ managerId: 1, status: 1 });
leaveRequestSchema.index({ status: 1, fromDate: 1 });
leaveRequestSchema.index({ hodId: 1, status: 1 });
var LeaveRequest = model4("LeaveRequest", leaveRequestSchema);

// src/domain/auditLabels.ts
var ACTION_LABELS = {
  SUBMITTED: "Applied for leave",
  EDITED: "Edited the request",
  APPROVED_BY_MANAGER: "Approved and sent to the HOD",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  INFO_REQUESTED: "Asked for more information",
  INFO_PROVIDED: "Provided more information",
  CANCELLED: "Withdrew the request",
  WITHDRAWN: "Took back approved leave",
  REMINDER_SENT: "Sent a reminder",
  ESCALATED: "Escalated to the HOD",
  EXPIRED: "Expired without a decision",
  DOCUMENT_UPLOADED: "Uploaded a document",
  DOCUMENT_VIEWED: "Opened a document",
  TEAM_JOIN_REQUESTED: "Asked to join a team",
  TEAM_JOIN_ACCEPTED: "Accepted a team member",
  TEAM_JOIN_REJECTED: "Declined a team request",
  PROFILE_UPDATED: "Updated their profile",
  PERSON_INVITED: "Added a person",
  INVITE_CANCELLED: "Cancelled an invitation",
  ORG_CHANGED: "Changed a person\u2019s place in the organisation",
  ROLE_CHANGED: "Changed a person\u2019s role",
  PERSON_DEACTIVATED: "Deactivated a person",
  PERSON_REACTIVATED: "Reactivated a person",
  DEPARTMENT_ADDED: "Added a department",
  DEPARTMENT_RENAMED: "Renamed a department",
  DEPARTMENT_REMOVED: "Removed a department",
  SETTINGS_UPDATED: "Changed the leave policy",
  HOLIDAY_ADDED: "Added a holiday",
  HOLIDAY_CHANGED: "Changed a holiday",
  HOLIDAY_REMOVED: "Removed a holiday",
  AUDIT_EXPORTED: "Exported the audit log",
  EMAIL: "Email notification",
  BALANCE_ADJUSTED: "Adjusted a balance",
  DELEGATION_SET: "Chose someone to decide in their place",
  DELEGATION_ENDED: "Ended a delegation",
  HANDOVER_SAVED: "Updated the handover",
  DOCUMENT_VERIFIED: "Checked a document",
  BLACKOUT_ADDED: "Blocked dates for leave",
  BLACKOUT_REMOVED: "Unblocked dates for leave",
  STAFFING_CHANGED: "Changed the minimum staffing",
  MONTH_CLOSED: "Signed off a month",
  REPORT_EXPORTED: "Exported a report"
};
var actionLabel = (code) => ACTION_LABELS[code] ?? "Other activity";
var STATUS_LABELS = {
  PENDING_MANAGER: "With manager",
  PENDING_HOD: "With HOD",
  INFO_REQUESTED: "Info needed",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired"
};
var ROLE_LABELS = {
  EMPLOYEE: "Employee",
  MANAGER: "Manager",
  ADMIN: "Admin (HOD)",
  SYSADMIN: "System admin",
  SYSTEM: "Automatic"
};
var EMAIL_LABELS = {
  SENT: "Sent",
  FAILED: "Failed to send",
  PREVIEW: "Preview only (demo address)",
  OFF: "Not sent: turned off by the recipient",
  NOT_CONFIGURED: "Not sent: email is not set up",
  NONE: "No email"
};
var FIELD_LABELS = {
  longLeaveThresholdDays: "Second approval after (consecutive days)",
  cancelNoticeDays: "Take back approved leave until (days before)",
  approvalSlaDays: "Time to decide (working days)",
  role: "Role",
  managerId: "Reports to",
  department: "Department",
  active: "Account",
  leaveType: "Leave type",
  dates: "Dates",
  workingDays: "Working days",
  approval: "Approval",
  reason: "Reason",
  documents: "Documents",
  carryExpiryMonth: "Carried days expire after month",
  autoApproveMaxDays: "Approve automatically up to (days)",
  monthlyAccrual: "Earned monthly",
  joinedOn: "Joining date",
  minPresent: "People needed",
  days: "Days",
  kind: "Reason type",
  from: "From",
  to: "To",
  halfDay: "Half day",
  optional: "Restricted holiday",
  date: "Date",
  name: "Name",
  location: "Location"
};
var typeLabel = (code) => LEAVE_TYPES.find((t) => t.code === code)?.label ?? code;
function readableChanges(before = {}, after = {}, nameOf) {
  const flat = (o) => {
    const { quotas, carryForward, ...rest } = o;
    return { ...rest, ...Object.fromEntries(Object.entries(carryForward ?? {}).map(([k, v]) => [`carry:${k}`, v])), ...Object.fromEntries(Object.entries(quotas ?? {}).map(([k, v]) => [`quota:${k}`, v])) };
  };
  const show = (key, v) => {
    if (v === null || v === void 0 || v === "") return key === "location" ? "Everyone" : "None";
    if (key === "role") return ROLE_LABELS[String(v)] ?? String(v);
    if (key === "leaveType") return typeLabel(String(v));
    if (key === "managerId") return nameOf(String(v));
    if (Array.isArray(v)) return v.map((x) => typeLabel(String(x))).join(", ") || "None";
    if (key === "kind") return { COMP_OFF: "Comp-off earned", ENCASHMENT: "Encashed", CORRECTION: "Correction" }[String(v)] ?? String(v);
    if (key === "halfDay") return v === "FIRST" ? "Morning" : "Afternoon";
    if (key === "optional") return v ? "Yes" : "No";
    if (key === "active") return v ? "Active" : "Deactivated";
    return String(v);
  };
  const a = flat(before), b = flat(after);
  return [.../* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => (k.startsWith("quota:") || k.startsWith("carry:") || FIELD_LABELS[k]) && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).map((k) => ({
    field: k.startsWith("quota:") ? `${typeLabel(k.slice(6))} quota (days a year)` : k.startsWith("carry:") ? `${typeLabel(k.slice(6))} carried forward (most days)` : FIELD_LABELS[k],
    before: k in a ? show(k, a[k]) : "",
    after: k in b ? show(k, b[k]) : ""
  }));
}

// src/domain/demo.ts
var DEMO_EMAIL = /(\+clerk_test@|@vista-demo\.com$)/i;
var isDemoAddress = (email) => !!email && DEMO_EMAIL.test(email);
var demoWritesAllowed = () => process.env.DEMO_WRITES === "allow";
var ANY_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
var HIDDEN_EMAIL = "hidden for privacy";
var hideRealEmails = (text3) => text3.replace(ANY_EMAIL, (email) => isDemoAddress(email) ? email : HIDDEN_EMAIL);
var DEMO_LOGINS = [
  { key: "sysadmin", firstName: "Sam", lastName: "Kurian", role: "SYSADMIN", code: "VST-0000", department: "IT", jobTitle: "IT Administrator" },
  { key: "admin", firstName: "Aditi", lastName: "Rao", role: "ADMIN", code: "VST-0001", department: "Leadership", jobTitle: "Head of Engineering" },
  { key: "manager", firstName: "Meera", lastName: "Menon", role: "MANAGER", code: "VST-0002", department: "Engineering", jobTitle: "Engineering Manager" },
  { key: "employee", firstName: "Arjun", lastName: "Shetty", role: "EMPLOYEE", code: "VST-0003", department: "Engineering", jobTitle: "Software Engineer" }
];
var demoEmail = (key) => `${key}+clerk_test@vista-demo.com`;
function demoProfile(d, ids) {
  const line = { sysadmin: [null, null], admin: [null, null], manager: [ids.admin, ids.admin], employee: [ids.manager, ids.admin] }[d.key];
  return {
    name: `${d.firstName} ${d.lastName}`,
    email: demoEmail(d.key),
    role: d.role,
    employeeCode: d.code,
    department: d.department,
    jobTitle: d.jobTitle,
    location: "Bengaluru",
    phone: "",
    active: true,
    emailPrefs: {},
    delegation: null,
    joinedOn: null,
    managerId: line[0],
    hodId: line[1]
  };
}

// src/domain/dates.ts
var DAY_MS = 24 * 60 * 60 * 1e3;
function parseDay(value) {
  return /* @__PURE__ */ new Date(`${value}T00:00:00.000Z`);
}
function formatDay(date) {
  return date.toISOString().slice(0, 10);
}
var ORG_TIME_ZONE = process.env.ORG_TIME_ZONE ?? "Asia/Kolkata";
var orgDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
function orgToday(now = /* @__PURE__ */ new Date()) {
  return parseDay(orgDateFmt.format(now));
}
function calendarDays(from, to) {
  return Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
}
function addDays(date, days2) {
  return new Date(date.getTime() + days2 * DAY_MS);
}
var isWeekend = (date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;
var NO_HOLIDAYS = /* @__PURE__ */ new Map();
function breakdown(from, to, holidays = NO_HOLIDAYS) {
  const result = { calendar: calendarDays(from, to), working: 0, weekend: 0, holidays: [], byYear: [] };
  for (let day3 = from; day3 <= to; day3 = addDays(day3, 1)) {
    const holiday = holidays.get(formatDay(day3));
    if (isWeekend(day3)) result.weekend++;
    else if (holiday) result.holidays.push({ date: formatDay(day3), name: holiday });
    else {
      result.working++;
      const year = day3.getUTCFullYear();
      const last = result.byYear.at(-1);
      if (last?.year === year) last.days++;
      else result.byYear.push({ year, days: 1 });
    }
  }
  return result;
}
function halved(days2) {
  return days2.working === 1 && days2.calendar === 1 ? { ...days2, working: 0.5, byYear: [{ ...days2.byYear[0], days: 0.5 }] } : days2;
}
function addWorkingDays(from, count2, holidays = NO_HOLIDAYS) {
  let day3 = from;
  while (count2 > 0) {
    day3 = addDays(day3, 1);
    if (!isWeekend(day3) && !holidays.has(formatDay(day3))) count2--;
  }
  return day3;
}

// src/services/auditService.ts
var SYSTEM = { id: "system", name: "Vista", role: "SYSTEM" };
async function record(actor, entry) {
  await AuditLog.create({
    ...entry,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role
  });
}
async function timeline(requestId) {
  const logs = await AuditLog.find({ requestId, action: { $ne: "EMAIL" } }).sort({ at: 1 }).lean();
  return logs.map((l) => {
    const meta = l.meta ?? {};
    return { ...l, meta: void 0, label: labelOf(l.action, meta), changes: meta.before ? readableChanges(meta.before, meta.after, () => "") : [] };
  });
}
var labelOf = (action, meta) => actionLabel(action) + (meta.override ? " (HOD override)" : meta.auto ? " automatically (low risk)" : meta.onBehalfOf ? ` for ${meta.onBehalfOf}` : "");
var escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
async function filterFor(viewer, query) {
  const and = [];
  and.push(query.action ? { action: query.action } : { action: { $ne: "EMAIL" } });
  if (query.requestId) and.push({ requestId: query.requestId });
  if (query.from) and.push({ at: { $gte: startOfOrgDay(query.from) } });
  if (query.to) and.push({ at: { $lt: startOfOrgDay(addDays(parseDay(query.to), 1).toISOString().slice(0, 10)) } });
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    const requests = await LeaveRequest.find({ employeeName: rx }).select("_id").limit(1e3).lean();
    and.push({ $or: [{ actorName: rx }, { "meta.target": rx }, { "meta.employeeName": rx }, { requestId: { $in: requests.map((r) => r._id) } }] });
  }
  if (isDemoAddress(viewer.email)) {
    const demoIds = (await User.find({ email: DEMO_EMAIL }).select("clerkId").lean()).map((u) => u.clerkId);
    and.push({ actorId: { $in: [...demoIds, SYSTEM.id] } });
  }
  return { $and: and };
}
function startOfOrgDay(day3) {
  const utc = parseDay(day3);
  const parts2 = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ORG_TIME_ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(utc).map((p) => [p.type, Number(p.value)]));
  return new Date(2 * +utc - Date.UTC(parts2.year, parts2.month - 1, parts2.day, parts2.hour, parts2.minute));
}
async function view(viewer, logs) {
  const requests = await LeaveRequest.find({ _id: { $in: logs.map((l) => l.requestId).filter(Boolean) } }).select("employeeId employeeName managerId hodId").lean();
  const byId = new Map(requests.map((r) => [String(r._id), r]));
  const metas = logs.map((l) => l.meta ?? {});
  const managerIds = metas.flatMap((m) => [m.before?.managerId, m.after?.managerId]).filter(Boolean);
  const targetIds = metas.map((m) => m.targetId).filter(Boolean);
  const names = new Map((await User.find({ clerkId: { $in: [...managerIds, ...targetIds] } }).select("clerkId name").lean()).map((u) => [u.clerkId, u.name]));
  return logs.map((l, i) => {
    const meta = metas[i];
    const request = l.requestId ? byId.get(String(l.requestId)) : void 0;
    const involved = !!request && [request.employeeId, request.managerId, request.hodId].includes(viewer.id);
    const personal = !!l.requestId || l.action.startsWith("TEAM_JOIN") || l.action === "DOCUMENT_UPLOADED";
    const hide = personal && !involved && l.actorId !== viewer.id;
    const written = l.action === "ORG_CHANGED" || l.action === "PERSON_INVITED" ? "" : l.comment || meta.filename || "";
    const changes = readableChanges(meta.before, meta.after, (id) => names.get(id) ?? "Former user").map((c) => hide && c.field === "Reason" ? { ...c, before: "Hidden", after: "Hidden" } : c);
    return {
      _id: String(l._id),
      at: l.at,
      actorId: l.actorRole === "SYSTEM" ? null : l.actorId,
      aboutId: request?.employeeId ?? meta.targetId ?? null,
      actorName: l.actorName,
      actorRole: l.actorRole,
      action: l.action,
      label: labelOf(l.action, meta),
      requestId: l.requestId ? String(l.requestId) : null,
      about: request?.employeeName ?? meta.target ?? (meta.targetId ? names.get(meta.targetId) : void 0) ?? meta.employeeName ?? meta.managerName ?? "",
      canOpen: involved,
      from: l.fromStatus ? STATUS_LABELS[l.fromStatus] ?? null : null,
      to: l.toStatus ? STATUS_LABELS[l.toStatus] ?? null : null,
      comment: l.action === "EMAIL" ? `To ${meta.to}: ${meta.subject}. ${EMAIL_LABELS[meta.status ?? "NONE"]}.` : hide ? "" : written,
      commentHidden: hide && !!written && l.action !== "EMAIL",
      changes
    };
  });
}
var fetchLogs = (filter, skip, limit) => AuditLog.find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(limit).lean();
async function search(viewer, query) {
  const filter = await filterFor(viewer, query);
  const [logs, total] = await Promise.all([fetchLogs(filter, (query.page - 1) * query.pageSize, query.pageSize), AuditLog.countDocuments(filter)]);
  return {
    items: await view(viewer, logs),
    total,
    page: query.page,
    pageSize: query.pageSize,
    actions: Object.entries(ACTION_LABELS).map(([code, label2]) => ({ code, label: label2 }))
  };
}
var EXPORT_LIMIT = 5e3;
var stamp = new Intl.DateTimeFormat("en-GB", { timeZone: ORG_TIME_ZONE, year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
var cell = (v) => `"${(/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
var csv = (rows2) => "\uFEFF" + rows2.map((l) => l.map(cell).join(",")).join("\r\n");
async function exportCsv(viewer, query) {
  const rows2 = await view(viewer, await fetchLogs(await filterFor(viewer, query), 0, EXPORT_LIMIT));
  await record(viewer, { action: "AUDIT_EXPORTED" });
  const header = ["When", "Who", "Role", "What", "About", "Status before", "Status after", "Changes", "Comment"];
  const lines = rows2.map((r) => [
    stamp.format(r.at),
    r.actorName,
    ROLE_LABELS[r.actorRole] ?? "",
    r.label,
    r.about,
    r.from ?? "",
    r.to ?? "",
    r.changes.map((c) => `${c.field}: ${c.before || "none"} \u2192 ${c.after || "none"}`).join("; "),
    r.commentHidden ? "Hidden" : r.comment
  ]);
  return csv([header, ...lines]);
}

// src/mail/mailService.ts
import { Resend } from "resend";

// src/mail/template.ts
var TONES = {
  pending: ["#fff4e0", "#b26a00"],
  hod: ["#eee7fa", "#5c0fd9"],
  info: ["#e7f1fa", "#216ba5"],
  approved: ["#e6f4ed", "#1f8a5b"],
  rejected: ["#fbeae7", "#c2412d"],
  neutral: ["#f0eef4", "#6b6478"]
};
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function renderEmail(c) {
  const font = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const status = c.status ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:4px"><tr><td style="border-left:3px solid ${TONES[c.status.tone][1]};padding:1px 0 1px 12px"><div style="font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#8a8496">Status</div><div style="font-size:14px;font-weight:600;color:${TONES[c.status.tone][1]};margin-top:2px">${esc(c.status.label)}</div></td></tr></table>` : "";
  const rows2 = (c.rows ?? []).map(([k, v]) => `<tr><td style="padding:10px 0;border-bottom:1px solid #efeaf6;color:#6b6478;font-size:13px;width:38%">${esc(k)}</td><td style="padding:10px 0;border-bottom:1px solid #efeaf6;color:#16121f;font-size:14px;font-weight:600">${esc(v)}</td></tr>`).join("");
  const quote = c.quote ? `<div style="margin:20px 0 0;padding:14px 16px;border-left:3px solid #ff6300;background:#fff7f1;border-radius:0 10px 10px 0"><div style="font-size:12px;color:#6b6478;margin-bottom:4px">${esc(c.quote.by)} wrote</div><div style="font-size:15px;color:#16121f;line-height:1.5">\u201C${esc(c.quote.text)}\u201D</div></div>` : "";
  const cta = c.cta ? `<a href="${esc(c.cta.url)}" style="display:inline-block;margin-top:24px;padding:13px 22px;background:#5c0fd9;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px">${esc(c.cta.label)}</a>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)}</title></head>
<body style="margin:0;padding:0;background:#f4f1fa;${font}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(c.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1fa;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
  <tr><td style="background:#5c0fd9;border-radius:18px 18px 0 0;padding:22px 28px;position:relative">
    <table role="presentation" width="100%"><tr>
      <td><span style="display:inline-block;width:30px;height:30px;border-radius:8px;background:#ffffff;color:#ff6300;font-weight:900;font-size:18px;line-height:30px;text-align:center">V</span>
      <span style="color:#ffffff;font-size:20px;font-weight:800;letter-spacing:.12em;vertical-align:middle;margin-left:8px">VISTA</span></td>
      <td align="right" style="color:#d9c8fb;font-size:12px">Leave, simplified</td>
    </tr></table>
  </td></tr>
  <tr><td style="height:4px;background:linear-gradient(90deg,#ff6300,#ff9a4d);background-color:#ff6300"></td></tr>
  <tr><td style="background:#ffffff;padding:30px 28px 32px;border-radius:0 0 18px 18px;box-shadow:0 8px 28px rgba(60,20,140,.08)">
    <div style="font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#6b6478">${esc(c.eyebrow)}</div>
    <h1 style="margin:8px 0 12px;font-size:24px;line-height:1.25;color:#16121f">${esc(c.title)}</h1>
    ${status}
    <p style="margin:16px 0 0;font-size:15px;line-height:1.6;color:#3b3546">${esc(c.intro)}</p>
    ${rows2 ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px">${rows2}</table>` : ""}
    ${quote}
    ${cta}
  </td></tr>
  <tr><td style="padding:18px 8px;text-align:center;font-size:12px;color:#8a8496;line-height:1.6">
    You're receiving this because of activity on your Vista leave account.<br>Vista \xB7 Hasta la vista, see you soon.
  </td></tr>
</table></td></tr></table></body></html>`;
}

// src/mail/mailService.ts
var client = null;
function appUrl(path = "") {
  const base = process.env.APP_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:5173");
  return base.replace(/\/$/, "") + path;
}
async function sendEmail(to, subject, content) {
  if (isDemoAddress(to)) return "PREVIEW";
  const key = process.env.RESEND_API_KEY;
  if (!key || process.env.NODE_ENV === "test") return "NOT_CONFIGURED";
  client ??= new Resend(key);
  try {
    const { error } = await client.emails.send({ from: process.env.EMAIL_FROM ?? "Vista <onboarding@resend.dev>", to, subject, html: renderEmail(content) });
    if (error) console.error("Resend error:", error.message);
    return error ? "FAILED" : "SENT";
  } catch (err) {
    console.error("Email failed:", err.message);
    return "FAILED";
  }
}

// src/models/Notification.ts
import { Schema as Schema5, model as model5 } from "mongoose";
var notificationSchema = new Schema5({
  userId: { type: String, required: true },
  kind: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, default: "" },
  link: { type: String, default: "" },
  readAt: { type: Date, default: null },
  email: {
    status: { type: String, enum: ["SENT", "FAILED", "PREVIEW", "OFF", "NOT_CONFIGURED", "NONE"], default: "NONE" },
    subject: { type: String, default: "" },
    /** What the email says, kept so demo accounts can open a preview. */
    content: { type: Schema5.Types.Mixed, default: null }
  },
  createdAt: { type: Date, default: () => /* @__PURE__ */ new Date() }
});
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 * 86400 });
var Notification = model5("Notification", notificationSchema);

// src/services/delegationService.ts
import { z } from "zod";

// src/domain/permissions.ts
var PERMISSIONS = {
  "leave.apply": { label: "Apply for own leave", roles: ["EMPLOYEE", "MANAGER", "ADMIN"] },
  "approvals.decide": { label: "Decide leave requests assigned to them", roles: ["MANAGER", "ADMIN", "SYSADMIN"] },
  "team.manage": { label: "Accept or decline people joining their team", roles: ["MANAGER"] },
  "dashboard.view": { label: "See the team or company dashboard", roles: ["MANAGER", "ADMIN", "SYSADMIN"] },
  "people.manage": { label: "Manage people, teams and invitations", roles: ["ADMIN", "SYSADMIN"] },
  "people.grantAdmin": { label: "Give or remove the Admin (HOD) role", roles: ["SYSADMIN"] },
  "holidays.manage": { label: "Edit the holiday calendar", roles: ["ADMIN", "SYSADMIN"] },
  "policy.manage": { label: "Change leave policy and quotas", roles: ["SYSADMIN"] },
  "reports.view": { label: "See reports, payroll export and month closing", roles: ["ADMIN", "SYSADMIN"] },
  "audit.view": { label: "See and export the audit log", roles: ["ADMIN", "SYSADMIN"] }
};
var can = (role, permission) => PERMISSIONS[permission].roles.includes(role);
var permissionsOf = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));

// src/services/delegationService.ts
var activeToday = () => {
  const t = formatDay(orgToday());
  return { "delegation.from": { $lte: t }, "delegation.to": { $gte: t } };
};
async function actsFor(userId) {
  return (await User.find({ "delegation.toId": userId, ...activeToday(), active: { $ne: false } }).select("clerkId name").lean()).map((u) => ({ id: u.clerkId, name: u.name }));
}
async function delegateOf(userId) {
  return (await User.findOne({ clerkId: userId, ...activeToday() }).select("delegation").lean())?.delegation?.toId ?? null;
}
var day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
var delegationSchema = z.object({ toId: z.string().min(1, "Choose a person."), from: day, to: day }).refine((v) => v.to >= v.from, { path: ["to"], message: "The last day must be on or after the first." });
async function candidates(user) {
  const people = await User.find({ role: { $in: ["MANAGER", "ADMIN", "SYSADMIN"] }, clerkId: { $ne: user.id }, active: { $ne: false } }).select("clerkId name role department email").sort({ name: 1 }).lean();
  return people.filter((p) => isDemoAddress(p.email) === isDemoAddress(user.email)).map((p) => ({ id: p.clerkId, name: p.name, role: p.role, department: p.department }));
}
async function getDelegation(user) {
  const mine = (await User.findOne({ clerkId: user.id }).select("delegation").lean())?.delegation;
  const [options, covering2] = await Promise.all([candidates(user), actsFor(user.id)]);
  const current = mine?.to && mine.to >= formatDay(orgToday()) ? { ...mine, name: options.find((o) => o.id === mine.toId)?.name ?? "Someone" } : null;
  return { current, options, covering: covering2 };
}
async function setDelegation(user, input) {
  if (input.to < formatDay(orgToday())) throw new AppError("DATE_IN_PAST", 400, "Those dates are in the past.", { to: "In the past" });
  const to = (await candidates(user)).find((c) => c.id === input.toId);
  if (!to || !can(to.role, "approvals.decide")) throw new AppError("INVALID_DELEGATE", 400, "Choose someone who can approve leave.", { toId: "Not available" });
  await User.updateOne({ clerkId: user.id }, { $set: { delegation: input } });
  await record(user, { action: "DELEGATION_SET", meta: { target: to.name, before: {}, after: { from: input.from, to: input.to } } });
  return getDelegation(user);
}
async function endDelegation(user) {
  await User.updateOne({ clerkId: user.id }, { $set: { delegation: null } });
  await record(user, { action: "DELEGATION_ENDED" });
  return getDelegation(user);
}

// src/mail/notifications.ts
var EMAIL_GROUPS = {
  approvals: "Requests that need my decision",
  decisions: "Updates on my own leave",
  reminders: "Reminders and escalations",
  team: "Team requests and team changes"
};
var fmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
var range = (r) => {
  const a = fmt.format(new Date(r.fromDate));
  const b = fmt.format(new Date(r.toDate));
  return a === b ? a : `${a} \u2013 ${b}`;
};
var typeLabel2 = (r) => getLeaveType(r.leaveType).label;
var days = (r) => `${r.workingDays} working day${r.workingDays === 1 ? "" : "s"}`;
var rows = (r) => [
  ["Employee", r.employeeName],
  ["Leave type", typeLabel2(r)],
  ["Dates", range(r)],
  ["Duration", days(r)],
  ["Approval", r.requiresHod ? "Manager, then HOD" : "One approval"]
];
async function tellApprover(userId, m) {
  await tell(userId, m);
  const delegate = await delegateOf(userId).catch(() => null);
  if (delegate) await tell(delegate, m);
}
async function tell(userId, m) {
  try {
    const user = await User.findOne({ clerkId: userId }).select("email name emailPrefs").lean();
    const { cta, ...email } = m.email;
    const content = { ...email, title: m.email.title ?? m.title, cta: { label: cta, url: appUrl(m.link) } };
    const wantsEmail = user?.emailPrefs?.[m.group] !== false;
    const status = !user?.email ? "NONE" : wantsEmail ? await sendEmail(user.email, m.subject, content) : "OFF";
    await Notification.create({ userId, kind: m.kind, title: m.title, body: m.body, link: m.link, email: { status, subject: m.subject, content: status === "PREVIEW" ? content : null } });
    if (user?.email) await record(SYSTEM, { requestId: m.requestId, action: "EMAIL", meta: { to: user.name, subject: m.subject, status } });
  } catch (err) {
    console.error("Notification failed:", err.message);
  }
}
async function emailOnly(to, subject, content) {
  const status = await sendEmail(to.email, subject, content);
  await record(SYSTEM, { action: "EMAIL", meta: { to: to.name, subject, status } });
}
async function leaveSubmitted(r, edited = false) {
  const verb = edited ? "changed their request for" : "requested";
  await tellApprover(r.managerId, {
    kind: "SUBMITTED",
    group: "approvals",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `${r.employeeName} ${verb} ${typeLabel2(r).toLowerCase()}`,
    body: `${range(r)} \xB7 ${days(r)}`,
    subject: `${r.employeeName} ${verb} ${days(r)} off`,
    email: {
      preheader: `${typeLabel2(r)} \xB7 ${range(r)}: needs your decision`,
      eyebrow: "Needs your decision",
      intro: r.requiresHod ? "Because of its length, it goes to the HOD after you approve it." : "Review the request and approve, reject or ask for more information.",
      status: { label: "Waiting for you", tone: "pending" },
      rows: rows(r),
      quote: { by: r.employeeName, text: r.reason },
      cta: "Review request"
    }
  });
}
async function leaveDecided(r, actorName, comment) {
  const quote = comment ? { by: actorName, text: comment } : void 0;
  const own = { group: "decisions", requestId: r._id, link: `/leaves/${r._id}` };
  if (r.status === "PENDING_HOD") {
    await tell(r.employeeId, {
      ...own,
      kind: "APPROVED",
      title: "Your manager approved your leave",
      body: `${range(r)} \xB7 now with the HOD for the final approval`,
      subject: "Your leave is approved by your manager \xB7 now with the HOD",
      email: {
        preheader: `${range(r)}: one more approval to go`,
        eyebrow: "Leave update",
        title: "Manager approved \xB7 one step left",
        intro: `${actorName} approved your leave. Because of its length, the HOD gives the final approval.`,
        status: { label: "With HOD", tone: "hod" },
        rows: rows(r),
        quote,
        cta: "Track request"
      }
    });
    await tellApprover(r.hodId, {
      kind: "SUBMITTED",
      group: "approvals",
      requestId: r._id,
      link: `/approvals/${r._id}`,
      title: `${r.employeeName}'s leave needs your final approval`,
      body: `${range(r)} \xB7 ${days(r)} \xB7 approved by ${actorName}`,
      subject: `${r.employeeName}'s leave needs final approval`,
      email: {
        preheader: `${days(r)} \xB7 approved by manager`,
        eyebrow: "Needs your decision",
        title: `Final approval: ${r.employeeName}`,
        intro: `${actorName} approved this request. It needs your final approval as HOD.`,
        status: { label: "Waiting for you", tone: "hod" },
        rows: rows(r),
        quote: { by: r.employeeName, text: r.reason },
        cta: "Review request"
      }
    });
    return;
  }
  const texts = {
    APPROVED: { kind: "APPROVED", subject: `Approved: your leave on ${range(r)}`, title: "Your leave is approved", tone: "approved", label: "Approved", cta: "View request", intro: `${actorName} approved your leave. Hasta la vista, enjoy your time off!` },
    REJECTED: { kind: "REJECTED", subject: "Your leave request was not approved", title: "Your leave was not approved", tone: "rejected", label: "Rejected", cta: "View request", intro: `${actorName} could not approve this request. Their note is below; the days are back in your balance and you can apply for other dates.` },
    INFO_REQUESTED: { kind: "INFO", subject: "More information needed for your leave", title: `${actorName} has a question about your leave`, tone: "info", label: "Info needed", cta: "Reply now", intro: `${actorName} needs a little more information before deciding. Reply from the request page.` }
  };
  const t = texts[r.status];
  if (!t) return;
  await tell(r.employeeId, {
    ...own,
    kind: t.kind,
    title: t.title,
    body: comment ? `${range(r)} \xB7 \u201C${comment}\u201D` : range(r),
    subject: t.subject,
    email: { preheader: `${typeLabel2(r)} \xB7 ${range(r)}`, eyebrow: "Leave update", intro: t.intro, status: { label: t.label, tone: t.tone }, rows: rows(r), quote, cta: t.cta }
  });
}
async function infoProvided(r, reply) {
  await tellApprover(r.status === "PENDING_HOD" ? r.hodId : r.managerId, {
    kind: "INFO",
    group: "approvals",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `${r.employeeName} replied to your question`,
    body: `\u201C${reply.slice(0, 120)}\u201D`,
    subject: `${r.employeeName} replied to your question`,
    email: { preheader: reply.slice(0, 90), eyebrow: "Needs your decision", intro: "The request is back in your queue.", status: { label: "Waiting for you", tone: "pending" }, rows: rows(r), quote: { by: r.employeeName, text: reply }, cta: "Review request" }
  });
}
async function reminder(r) {
  await tellApprover(r.status === "PENDING_HOD" ? r.hodId : r.managerId, {
    kind: "REMINDER",
    group: "reminders",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `Reminder: ${r.employeeName} is waiting for your decision`,
    body: `${typeLabel2(r)} \xB7 ${range(r)}`,
    subject: `Reminder: ${r.employeeName}'s leave request`,
    email: { preheader: `${typeLabel2(r)} \xB7 ${range(r)}`, eyebrow: "Reminder", intro: `${r.employeeName} asked us to remind you about this request.`, status: { label: "Waiting for you", tone: "pending" }, rows: rows(r), cta: "Review request" }
  });
}
async function escalated(r) {
  await tell(r.hodId, {
    kind: "ESCALATION",
    group: "reminders",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `${r.employeeName}'s request is late and was escalated to you`,
    body: `${range(r)} \xB7 the manager has not decided in time`,
    subject: `Escalated: ${r.employeeName}'s leave request`,
    email: { preheader: "The manager has not decided in time", eyebrow: "Escalation", intro: "The manager has not decided within the expected time. They still can, or you can decide instead.", status: { label: "Late", tone: "rejected" }, rows: rows(r), cta: "Review request" }
  });
  await tell(r.employeeId, {
    kind: "ESCALATION",
    group: "decisions",
    requestId: r._id,
    link: `/leaves/${r._id}`,
    title: "Your request was escalated to the HOD",
    body: `${range(r)} \xB7 your manager has not decided in time`,
    subject: "Your leave request was escalated",
    email: { preheader: range(r), eyebrow: "Leave update", intro: "Your manager has not decided within the expected time, so the HOD has been told and can decide instead. You don\u2019t need to do anything.", status: { label: "Escalated", tone: "hod" }, rows: rows(r), cta: "Track request" }
  });
}
async function expired(r) {
  await tell(r.employeeId, {
    kind: "EXPIRED",
    group: "decisions",
    requestId: r._id,
    link: `/leaves/${r._id}`,
    title: "Your request expired without a decision",
    body: `${range(r)} \xB7 the days are back in your balance`,
    subject: "Your leave request expired",
    email: { preheader: range(r), eyebrow: "Leave update", intro: "The start date passed before anyone decided, so this request is closed and the days are back in your balance. If you did take this time off, please talk to your manager.", status: { label: "Expired", tone: "neutral" }, rows: rows(r), cta: "View request" }
  });
}
async function autoApproved(r) {
  await leaveDecided(r, "Vista", "");
  await tell(r.managerId, {
    kind: "TEAM",
    group: "team",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `${r.employeeName}'s leave was approved automatically`,
    body: `${range(r)} \xB7 ${days(r)} \xB7 nobody else is off`,
    subject: `Approved automatically: ${r.employeeName}`,
    email: { preheader: range(r), eyebrow: "Team update", intro: "This was short, ordinary leave with nobody else in the team away, so the leave policy approved it. There is nothing for you to do.", status: { label: "Approved", tone: "approved" }, rows: rows(r), cta: "View request" }
  });
}
async function covering(coverId, r, items) {
  await tell(coverId, {
    kind: "TEAM",
    group: "team",
    requestId: r._id,
    link: "/calendar",
    title: `${r.employeeName} asked you to cover for them`,
    body: `${range(r)}${items.length ? ` \xB7 ${items.join("; ")}`.slice(0, 200) : ""}`,
    subject: `You are covering for ${r.employeeName}`,
    email: { preheader: range(r), eyebrow: "Handover", intro: `${r.employeeName} named you as their cover while they are away.`, rows: [["Dates", range(r)], ...items.map((t, i) => [`Task ${i + 1}`, t])], cta: "Open the calendar" }
  });
}
async function digest(userId, waiting, late, off) {
  const title = `${waiting} leave request${waiting === 1 ? " is" : "s are"} waiting for you`;
  const body = [late ? `${late} past the deadline` : "", off.length ? `Off today: ${off.join(", ")}` : "Everyone is in today"].filter(Boolean).join(" \xB7 ");
  await tell(userId, {
    kind: "DIGEST",
    group: "reminders",
    link: "/approvals",
    title,
    body,
    subject: title,
    email: { preheader: body, eyebrow: "Your day", intro: body, cta: "Open approvals" }
  });
}
async function leaveWithdrawn(r) {
  await tell(r.managerId, {
    kind: "TEAM",
    group: "team",
    requestId: r._id,
    link: `/approvals/${r._id}`,
    title: `${r.employeeName} took back approved leave`,
    body: `${range(r)} is no longer off`,
    subject: `${r.employeeName} took back approved leave`,
    email: { preheader: `${range(r)} is no longer off`, eyebrow: "Team update", title: `${r.employeeName} will be working after all`, intro: "They withdrew leave you had approved. Their balance has been restored automatically.", status: { label: "Withdrawn", tone: "neutral" }, rows: rows(r), cta: "View request" }
  });
}
async function joinRequested(managerId, employeeName, employeeEmail, message) {
  await tell(managerId, {
    kind: "TEAM",
    group: "team",
    link: "/team",
    title: `${employeeName} wants to join your team`,
    body: message,
    subject: `${employeeName} wants to join your team`,
    email: { preheader: "Accept or decline in Vista", eyebrow: "Team request", intro: "Once you accept, they can apply for leave and their requests will come to you.", status: { label: "Waiting for you", tone: "pending" }, rows: [["Name", employeeName], ["Email", employeeEmail]], quote: message ? { by: employeeName, text: message } : void 0, cta: "Open team requests" }
  });
}
async function joinDecided(employeeId, managerName, accepted, comment) {
  await tell(employeeId, {
    kind: "TEAM",
    group: "team",
    link: accepted ? "/apply" : "/",
    title: accepted ? `You are in ${managerName}'s team` : `${managerName} declined your team request`,
    body: comment || (accepted ? "You can now apply for leave." : "You can ask another manager."),
    subject: accepted ? `You're in ${managerName}'s team` : "Your team request was declined",
    email: {
      preheader: accepted ? "You can now apply for leave" : "You can ask another manager",
      eyebrow: "Team update",
      intro: accepted ? "You can now apply for leave in Vista. Your requests go to your manager first." : "You can search for another manager and send a new request.",
      status: { label: accepted ? "Accepted" : "Declined", tone: accepted ? "approved" : "rejected" },
      quote: comment ? { by: managerName, text: comment } : void 0,
      cta: accepted ? "Apply for leave" : "Find your manager"
    }
  });
}
async function policyChanged(actorId) {
  try {
    const people = await User.find({ clerkId: { $ne: actorId }, active: { $ne: false } }).select("clerkId").lean();
    await Notification.insertMany(people.map((p) => ({ userId: p.clerkId, kind: "POLICY", title: "The leave policy changed", body: "Quotas or approval rules were updated. Your balances already reflect it.", link: "/" })));
  } catch (err) {
    console.error("Notification failed:", err.message);
  }
}

// src/services/inviteService.ts
var inviteSchema2 = z2.object({
  email: z2.string().trim().toLowerCase().email("Enter a valid email address."),
  name: z2.string().trim().min(2, "Enter their full name.").max(60),
  role: z2.enum(["EMPLOYEE", "MANAGER", "ADMIN"]).default("EMPLOYEE"),
  managerId: z2.string().min(1).nullable().default(null),
  department: z2.string().trim().min(1, "Enter a department.").max(60),
  jobTitle: z2.string().trim().max(60).default("")
});
async function createInvite(actor, input, checkOnly = false) {
  if (await User.exists({ email: input.email })) throw new AppError("ALREADY_A_USER", 409, "Someone with this email already uses Vista. Edit them in People instead.");
  if (input.role === "ADMIN" && !can(actor.role, "people.grantAdmin")) throw new AppError("FORBIDDEN", 403, "Only the system admin can add another admin.");
  if (input.role !== "ADMIN") {
    if (!input.managerId) throw new AppError("MANAGER_REQUIRED", 400, "Choose who they will report to.", { managerId: "Required" });
    const manager = await User.findOne({ clerkId: input.managerId }).lean();
    if (!manager || manager.active === false || !["MANAGER", "ADMIN"].includes(manager.role)) throw new AppError("INVALID_MANAGER", 400, "Pick a manager or admin.");
    if (input.role === "MANAGER" && manager.role !== "ADMIN") throw new AppError("INVALID_MANAGER", 400, "Managers report to an admin (HOD).");
  }
  if (checkOnly) {
    if (await Invite.exists({ email: input.email, claimedBy: null })) throw new AppError("ALREADY_INVITED", 409, "This email already has an open invite.");
    return null;
  }
  try {
    const invite = await Invite.create({ ...input, managerId: input.role === "ADMIN" ? null : input.managerId, invitedBy: actor.id });
    await record(actor, { action: "PERSON_INVITED", meta: { target: input.name, inviteId: invite.id, before: {}, after: { role: input.role, managerId: input.managerId, department: input.department } } });
    await emailOnly({ name: input.name, email: input.email }, "You've been added to Vista", {
      preheader: "Sign in with this email to get started",
      eyebrow: "Welcome",
      title: `Welcome to Vista, ${input.name.split(" ")[0]}`,
      intro: `Your account is ready. Sign in with ${input.email} and you'll land directly in your team, ready to apply for leave.`,
      rows: [["Role", input.role === "ADMIN" ? "Admin \xB7 HOD" : input.role === "MANAGER" ? "Manager" : "Employee"], ["Department", input.department], ...input.jobTitle ? [["Job title", input.jobTitle]] : []],
      cta: { label: "Sign in to Vista", url: appUrl("/") }
    });
    return invite.toObject();
  } catch (err) {
    if (err.code === 11e3) throw new AppError("ALREADY_INVITED", 409, "This email already has an open invite.");
    throw err;
  }
}
async function listOpenInvites(viewer) {
  return Invite.find({ claimedBy: null, ...isDemoAddress(viewer.email) ? { email: DEMO_EMAIL } : {} }).sort({ createdAt: -1 }).lean();
}
async function cancelInvite(actor, id) {
  const invite = await Invite.findOneAndDelete({ _id: id, claimedBy: null }).lean().catch(() => null);
  if (!invite) throw new AppError("NOT_FOUND", 404, "Invite not found or already used.");
  await record(actor, { action: "INVITE_CANCELLED", meta: { target: invite.name } });
  return { ok: true };
}
async function claimInvite(clerkId, email) {
  if (!email) return null;
  return Invite.findOneAndUpdate({ email: email.toLowerCase(), claimedBy: null }, { $set: { claimedBy: clerkId, claimedAt: /* @__PURE__ */ new Date() } }, { returnDocument: "after" }).lean();
}

// src/auth/requireAuth.ts
var CACHE_MS = 3e4;
var cache = /* @__PURE__ */ new Map();
function forgetUser(id) {
  cache.delete(id);
}
async function requireAuth(req, _res, next) {
  if (process.env.NODE_ENV === "test") {
    const header = req.header("x-test-user");
    if (!header) throw new AppError("UNAUTHENTICATED", 401, "Please sign in to continue.");
    req.user = JSON.parse(header);
    return next();
  }
  const { userId } = getAuth(req);
  if (!userId) throw new AppError("UNAUTHENTICATED", 401, "Please sign in to continue.");
  req.user = await loadUser(userId);
  next();
}
async function loadUser(clerkId) {
  const hit = cache.get(clerkId);
  if (hit && hit.until > Date.now()) return hit.user;
  const doc = await User.findOne({ clerkId }).lean() ?? await createFromClerk(clerkId);
  if (doc.active === false) throw new AppError("ACCOUNT_DEACTIVATED", 403, "Your Vista account has been deactivated. Please contact your admin if this is a mistake.");
  const user = toCurrentUser(doc);
  cache.set(clerkId, { user, until: Date.now() + CACHE_MS });
  return user;
}
async function createFromClerk(clerkId) {
  const clerkUser = await clerkClient.users.getUser(clerkId);
  const email = clerkUser.primaryEmailAddress?.emailAddress ?? "";
  const name = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") || email.split("@")[0] || "New employee";
  try {
    const invite = await claimInvite(clerkId, email);
    if (invite) {
      const manager = invite.managerId ? await User.findOne({ clerkId: invite.managerId }).lean() : null;
      const hodId = !manager ? null : manager.role === "ADMIN" ? manager.clerkId : manager.hodId ?? manager.managerId ?? manager.clerkId;
      return await User.create({
        clerkId,
        name: invite.name,
        email,
        role: invite.role,
        employeeCode: await nextEmployeeCode(),
        department: invite.department,
        jobTitle: invite.jobTitle,
        managerId: invite.managerId,
        hodId
      });
    }
    return await User.create({ clerkId, name, email, role: "EMPLOYEE", employeeCode: await nextEmployeeCode() });
  } catch (err) {
    const existing = await User.findOne({ clerkId });
    if (existing) return existing;
    throw err;
  }
}
async function nextEmployeeCode() {
  const count2 = await User.countDocuments();
  return `VST-${1001 + count2}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
}
function toCurrentUser(doc) {
  return {
    id: doc.clerkId,
    name: doc.name,
    email: doc.email,
    role: doc.role,
    department: doc.department ?? "Unassigned",
    employeeCode: doc.employeeCode,
    jobTitle: doc.jobTitle ?? "",
    phone: doc.phone ?? "",
    location: doc.location ?? "",
    managerId: doc.managerId ?? null,
    hodId: doc.hodId ?? null,
    avatarSeed: doc.clerkId
  };
}
function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.user || !can(req.user.role, permission)) {
      throw new AppError("FORBIDDEN", 403, "You don't have access to this page.");
    }
    next();
  };
}

// src/middleware/errorHandler.ts
import { ZodError } from "zod";
import multer from "multer";
function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, fields: err.fields } });
  }
  if (err instanceof ZodError) {
    const fields = {};
    for (const issue of err.issues) fields[issue.path.join(".") || "body"] ??= issue.message;
    const first = err.issues[0]?.message ?? "Some fields need attention.";
    return res.status(400).json({ error: { code: "VALIDATION", message: first, fields } });
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    return res.status(tooBig ? 413 : 400).json({
      error: { code: tooBig ? "FILE_TOO_LARGE" : "UPLOAD_ERROR", message: tooBig ? "Files must be 4 MB or smaller." : "The upload failed. Please try again." }
    });
  }
  console.error(err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Please try again in a moment." } });
}

// src/routes/leaves.ts
import { Router } from "express";

// src/domain/schemas.ts
import { z as z3 } from "zod";

// src/domain/workflow.ts
var APPROVER_ACTIONS = ["APPROVE", "REJECT", "REQUEST_INFO"];
var OPEN_STATUSES = ["PENDING_MANAGER", "PENDING_HOD", "INFO_REQUESTED"];
var ACTIVE_STATUSES = [...OPEN_STATUSES, "APPROVED"];
function transition(request, action, actor, comment, cancelContext, override = false) {
  if (action === "CANCEL") return cancel(request, actor, cancelContext);
  if (action === "RESPOND") return respond(request, actor);
  if (action === "EDIT") return edit(request, actor);
  return decide(request, action, actor, comment, override);
}
function cancel(request, actor, ctx) {
  if (actor.id !== request.employeeId) {
    throw new AppError("FORBIDDEN", 403, "Only the employee who applied can cancel this request.");
  }
  if (request.status === "APPROVED" && ctx) {
    if (ctx.daysUntilStart < ctx.noticeDays) {
      throw new AppError("TOO_LATE_TO_CANCEL", 409, `Approved leave can be taken back up to ${ctx.noticeDays} day${ctx.noticeDays === 1 ? "" : "s"} before it starts. Please talk to your manager.`);
    }
    return { status: "CANCELLED", stage: request.stage };
  }
  if (!OPEN_STATUSES.includes(request.status)) {
    throw new AppError("NOT_CANCELLABLE", 409, `This request is already ${label(request.status)} and can no longer be cancelled.`);
  }
  return { status: "CANCELLED", stage: request.stage };
}
function edit(request, actor) {
  if (actor.id !== request.employeeId) {
    throw new AppError("FORBIDDEN", 403, "Only the employee who applied can edit this request.");
  }
  if (!OPEN_STATUSES.includes(request.status)) {
    throw new AppError("NOT_EDITABLE", 409, `This request is already ${label(request.status)} and can no longer be edited.`);
  }
  return { status: "PENDING_MANAGER", stage: "MANAGER" };
}
function canOverride(request, actorId) {
  return request.status === "PENDING_MANAGER" && !!request.escalatedAt && actorId === request.hodId && actorId !== request.managerId && actorId !== request.employeeId;
}
function respond(request, actor) {
  if (actor.id !== request.employeeId) {
    throw new AppError("FORBIDDEN", 403, "Only the employee who applied can respond.");
  }
  if (request.status !== "INFO_REQUESTED") {
    throw new AppError("NO_INFO_REQUESTED", 409, "Nobody has asked for more information on this request.");
  }
  return { status: request.stage === "HOD" ? "PENDING_HOD" : "PENDING_MANAGER", stage: request.stage };
}
function decide(request, action, actor, comment, override = false) {
  if (actor.id === request.employeeId) {
    throw new AppError("SELF_APPROVAL", 403, "You cannot approve or reject your own leave.");
  }
  const expectedApprover = request.status === "PENDING_HOD" ? request.hodId : request.managerId;
  const isPending = request.status === "PENDING_MANAGER" || request.status === "PENDING_HOD";
  if (!isPending) {
    throw new AppError("NOT_PENDING", 409, `This request is ${label(request.status)}, so there is nothing to decide right now.`);
  }
  const overriding = override && canOverride(request, actor.id);
  if (actor.id !== expectedApprover && !overriding) {
    throw new AppError("NOT_YOUR_APPROVAL", 403, `This request is waiting for the ${request.status === "PENDING_HOD" ? "HOD" : "manager"}, not you.`);
  }
  if (overriding && !comment?.trim()) {
    throw new AppError("COMMENT_REQUIRED", 400, "Please say why you are deciding instead of the manager.", { comment: "Required" });
  }
  if ((action === "REJECT" || action === "REQUEST_INFO") && !comment?.trim()) {
    const verb = action === "REJECT" ? "rejecting" : "asking for more information";
    throw new AppError("COMMENT_REQUIRED", 400, `Please add a comment when ${verb}, so the employee knows why.`, { comment: "Required" });
  }
  if (action === "REJECT") return { status: "REJECTED", stage: request.stage };
  if (action === "REQUEST_INFO") return { status: "INFO_REQUESTED", stage: request.stage };
  if (overriding) return { status: "APPROVED", stage: "HOD" };
  if (request.status === "PENDING_MANAGER" && request.requiresHod) {
    return { status: "PENDING_HOD", stage: "HOD" };
  }
  return { status: "APPROVED", stage: request.stage };
}
var LABELS = {
  PENDING_MANAGER: "waiting for the manager",
  PENDING_HOD: "waiting for the HOD",
  INFO_REQUESTED: "waiting for more information",
  APPROVED: "approved",
  REJECTED: "rejected",
  CANCELLED: "cancelled",
  EXPIRED: "expired"
};
function label(status) {
  return LABELS[status];
}

// src/domain/schemas.ts
var day2 = z3.string({ error: "Please pick a date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD.").refine((v) => {
  const d = /* @__PURE__ */ new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "That date does not exist.");
var objectId = z3.string().regex(/^[a-f0-9]{24}$/, "Invalid document id.");
var halfDay = z3.enum(["FIRST", "SECOND"]).nullable().optional().default(null);
var createLeaveSchema = z3.object({
  leaveType: z3.enum(LEAVE_TYPE_CODES, { error: "Please choose a leave type." }),
  fromDate: day2,
  toDate: day2,
  reason: z3.string({ error: "Please tell us the reason." }).trim().min(3, "Please add a short reason (at least 3 characters).").max(500, "Keep the reason under 500 characters."),
  documentIds: z3.array(objectId).max(5, "You can attach up to 5 documents.").default([]),
  halfDay
}).refine((v) => !v.halfDay || v.fromDate === v.toDate, { path: ["halfDay"], message: "Half a day only works for a single date." }).refine((v) => v.toDate >= v.fromDate, {
  path: ["toDate"],
  message: "The end date must be on or after the start date."
});
var actionSchema = z3.object({
  action: z3.enum(APPROVER_ACTIONS, { error: "Choose approve, reject or request info." }),
  comment: z3.string().trim().max(500, "Keep the comment under 500 characters.").optional().default(""),
  /** The HOD deciding instead of the manager, on an escalated request. */
  override: z3.boolean().optional().default(false)
});
var previewSchema = z3.object({
  leaveType: z3.enum(LEAVE_TYPE_CODES, { error: "Please choose a leave type." }),
  fromDate: day2,
  toDate: day2,
  halfDay,
  /** When editing: the request being edited, so it does not clash with itself. */
  requestId: objectId.optional()
});
var text = z3.string().trim().max(80).optional().default("");
var pageSchema = {
  page: z3.coerce.number().int().min(1).catch(1),
  pageSize: z3.coerce.number().int().min(1).max(100).catch(20)
};
var approvalQuerySchema = z3.object({
  scope: z3.enum(["pending", "all"]).catch("pending"),
  q: text,
  status: text,
  type: text,
  team: text,
  from: day2.optional().or(z3.literal("")),
  to: day2.optional().or(z3.literal("")),
  sort: z3.enum(["urgent", "newest", "waiting", "start"]).optional().catch(void 0),
  ...pageSchema
});
var bulkSchema = z3.object({ ids: z3.array(objectId).min(1, "Choose at least one request.").max(50) });
var auditQuerySchema = z3.object({
  q: text,
  action: text,
  requestId: objectId.optional().or(z3.literal("")),
  from: day2.optional().or(z3.literal("")),
  to: day2.optional().or(z3.literal("")),
  ...pageSchema
});
var respondSchema = z3.object({
  comment: z3.string().trim().min(3, "Please add a short reply.").max(500),
  documentIds: z3.array(objectId).max(5).default([])
});
var listQuerySchema = z3.object({
  status: z3.string().optional()
});

// src/services/leaveService.ts
import { Types as Types3 } from "mongoose";

// src/models/Blackout.ts
import { Schema as Schema6, model as model6 } from "mongoose";
var schema = new Schema6({ from: { type: String, required: true }, to: { type: String, required: true }, name: { type: String, required: true }, department: { type: String, default: null } }, { timestamps: true });
var Blackout = model6("Blackout", schema);

// src/services/leaveService.ts
import { z as z8 } from "zod";

// src/services/coverageService.ts
import { z as z7 } from "zod";

// src/models/Department.ts
import { Schema as Schema7, model as model7 } from "mongoose";
var departmentSchema = new Schema7({ name: { type: String, required: true, unique: true }, minPresent: { type: Number, default: 0 } }, { timestamps: true });
var Department = model7("Department", departmentSchema);

// src/services/holidayService.ts
import { z as z4 } from "zod";

// src/models/Holiday.ts
import { Schema as Schema8, model as model8 } from "mongoose";
var holidaySchema = new Schema8(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    name: { type: String, required: true },
    /** Restricted (optional) holidays are working days unless you take one of your restricted-holiday days. */
    optional: { type: Boolean, default: false },
    location: { type: String, default: null }
  },
  { timestamps: true }
);
holidaySchema.index({ date: 1, location: 1 }, { unique: true });
var Holiday = model8("Holiday", holidaySchema);

// src/models/Settings.ts
import { Schema as Schema9, model as model9 } from "mongoose";
var settingsSchema = new Schema9(
  {
    _id: { type: String, default: "org" },
    longLeaveThresholdDays: { type: Number, default: 3 },
    cancelNoticeDays: { type: Number, default: 2 },
    /** Working days an approver has before a request counts as late. */
    approvalSlaDays: { type: Number, default: 2 },
    /** Years whose default holidays were already added, so deleting one does not bring it back. */
    holidayYears: { type: [Number], default: [] },
    /** Leave types earned month by month instead of all on 1 January. */
    monthlyAccrual: { type: [String], default: [] },
    /** Most unused days that move into the next year, per leave type. */
    carryForward: { type: Map, of: Number, default: {} },
    /** Carried days lapse at the end of this month (3 = 31 March). */
    carryExpiryMonth: { type: Number, default: 3 },
    /** Low-risk requests up to this many days are approved automatically; 0 = off. */
    autoApproveMaxDays: { type: Number, default: 0 },
    quotas: { type: Map, of: Number, default: {} },
    updatedBy: { type: String, default: "" },
    updatedById: { type: String, default: "" }
  },
  { timestamps: true }
);
var Settings = model9("Settings", settingsSchema);

// src/domain/holidays.ts
var OPTIONAL = [["01-14", "Makar Sankranti"], ["04-14", "Ambedkar Jayanti"], ["12-24", "Christmas Eve"], ["12-31", "New Year's Eve"]];
var EVERY_YEAR = [
  ["01-01", "New Year's Day", null],
  ["01-26", "Republic Day", null],
  ["05-01", "Labour Day", null],
  ["06-02", "Telangana Formation Day", "Hyderabad"],
  ["08-15", "Independence Day", null],
  ["10-02", "Gandhi Jayanti", null],
  ["11-01", "Kannada Rajyotsava", "Bengaluru"],
  ["12-25", "Christmas Day", null]
];
var FESTIVALS = {
  2026: [["03-04", "Holi"], ["04-03", "Good Friday"], ["10-20", "Dussehra"], ["11-08", "Diwali"]],
  2027: [["03-23", "Holi"], ["03-26", "Good Friday"], ["10-09", "Dussehra"], ["10-29", "Diwali"]]
};
function defaultHolidays(year) {
  return [
    ...EVERY_YEAR.map(([day3, name, location]) => ({ date: `${year}-${day3}`, name, location })),
    ...(FESTIVALS[year] ?? []).map(([day3, name]) => ({ date: `${year}-${day3}`, name, location: null })),
    ...OPTIONAL.map(([day3, name]) => ({ date: `${year}-${day3}`, name, location: null, optional: true }))
  ].sort((a, b) => a.date.localeCompare(b.date));
}

// src/services/holidayService.ts
var CACHE_MS2 = process.env.NODE_ENV === "test" ? 0 : 3e4;
var cache2 = /* @__PURE__ */ new Map();
async function holidaysOf(year) {
  const hit = cache2.get(year);
  if (hit && hit.until > Date.now()) return hit.rows;
  const settings = await Settings.findById("org").select("holidayYears").lean();
  if (!settings?.holidayYears?.includes(year)) {
    await Holiday.bulkWrite(
      defaultHolidays(year).map((h) => ({ updateOne: { filter: { date: h.date, location: h.location }, update: { $setOnInsert: h }, upsert: true } })),
      { ordered: false }
    ).catch((err) => {
      if (err.code !== 11e3) throw err;
    });
    await Settings.updateOne({ _id: "org" }, { $addToSet: { holidayYears: year } }, { upsert: true }).catch((err) => {
      if (err.code !== 11e3) throw err;
    });
  }
  const rows2 = await Holiday.find({ date: { $regex: `^${year}-` } }).select("date name location optional").sort({ date: 1 }).lean();
  cache2.set(year, { rows: rows2, until: Date.now() + CACHE_MS2 });
  return rows2;
}
async function holidayMap(from, to, location) {
  const map = /* @__PURE__ */ new Map();
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
    for (const h of await holidaysOf(y)) if (!h.optional && (!h.location || h.location === location)) map.set(h.date, h.name);
  }
  return map;
}
async function optionalHolidays(from, to, location) {
  const list = [];
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
    for (const h of await holidaysOf(y)) if (h.optional && (!h.location || h.location === location)) list.push({ date: h.date, name: h.name });
  }
  return list;
}
var upcomingHolidayMap = (from) => holidayMap(from, addDays(from, 60));
var holidaySchema2 = z4.object({
  date: z4.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").refine((v) => !Number.isNaN(Date.parse(v)), "That date does not exist."),
  name: z4.string().trim().min(2, "Give the holiday a name.").max(60),
  location: z4.string().trim().max(60).nullable().default(null).transform((v) => v || null),
  optional: z4.boolean().default(false)
});
var duplicate = (err) => err.code === 11e3 ? new AppError("HOLIDAY_EXISTS", 409, "There is already a holiday on that date for that location.", { date: "Already a holiday" }) : err;
var view2 = (h) => ({ date: h.date, name: h.name, location: h.location ?? null, optional: !!h.optional });
async function addHoliday(actor, input) {
  await holidaysOf(Number(input.date.slice(0, 4)));
  const created = await Holiday.create(input).catch((err) => {
    throw duplicate(err);
  });
  cache2.clear();
  await record(actor, { action: "HOLIDAY_ADDED", meta: { target: input.name, before: {}, after: input } });
  return created.toObject();
}
async function editHoliday(actor, id, input) {
  const before = await Holiday.findById(id).lean().catch(() => null);
  if (!before) throw new AppError("NOT_FOUND", 404, "Holiday not found.");
  await Holiday.updateOne({ _id: id }, { $set: input }).catch((err) => {
    throw duplicate(err);
  });
  cache2.clear();
  await record(actor, { action: "HOLIDAY_CHANGED", meta: { target: input.name, before: view2(before), after: input } });
  return { ...before, ...input };
}
async function removeHoliday(actor, id) {
  const gone = await Holiday.findByIdAndDelete(id).lean().catch(() => null);
  if (!gone) throw new AppError("NOT_FOUND", 404, "Holiday not found.");
  cache2.clear();
  await record(actor, { action: "HOLIDAY_REMOVED", meta: { target: gone.name, before: view2(gone), after: {} } });
  return { ok: true };
}

// src/services/peopleService.ts
import { z as z6 } from "zod";

// src/models/BalanceAdjustment.ts
import { Schema as Schema10, model as model10 } from "mongoose";
var schema2 = new Schema10(
  {
    userId: { type: String, required: true },
    leaveType: { type: String, required: true },
    year: { type: Number, required: true },
    /** Positive adds days, negative takes them away. */
    days: { type: Number, required: true },
    kind: { type: String, enum: ["COMP_OFF", "ENCASHMENT", "CORRECTION"], required: true },
    reason: { type: String, required: true },
    byId: { type: String, required: true },
    byName: { type: String, required: true }
  },
  { timestamps: true }
);
schema2.index({ userId: 1, year: 1 });
var BalanceAdjustment = model10("BalanceAdjustment", schema2);

// src/services/settingsService.ts
import { z as z5 } from "zod";
var CACHE_MS3 = process.env.NODE_ENV === "test" ? 0 : 15e3;
var cached = null;
var forgetPolicy = () => {
  cached = null;
};
async function getPolicy() {
  if (cached && cached.until > Date.now()) return cached.policy;
  const doc = await Settings.findById("org").lean();
  const saved = doc?.quotas ?? {};
  const quotas = {};
  for (const t of LEAVE_TYPES) quotas[t.code] = t.quota === null ? null : saved[t.code] ?? t.quota;
  const policy = {
    longLeaveThresholdDays: doc?.longLeaveThresholdDays ?? 3,
    cancelNoticeDays: doc?.cancelNoticeDays ?? 2,
    approvalSlaDays: doc?.approvalSlaDays ?? 2,
    quotas,
    monthlyAccrual: [...doc?.monthlyAccrual ?? []],
    carryForward: { ...doc?.carryForward ?? {} },
    carryExpiryMonth: doc?.carryExpiryMonth ?? 3,
    autoApproveMaxDays: doc?.autoApproveMaxDays ?? 0
  };
  cached = { policy, until: Date.now() + CACHE_MS3 };
  return policy;
}
var settingsSchema2 = z5.object({
  longLeaveThresholdDays: z5.coerce.number().int().min(1, "At least 1 day.").max(30, "At most 30 days."),
  cancelNoticeDays: z5.coerce.number().int().min(0, "Cannot be negative.").max(60, "At most 60 days."),
  approvalSlaDays: z5.coerce.number().int().min(1, "At least 1 day.").max(30, "At most 30 days.").optional(),
  quotas: z5.record(z5.string(), z5.coerce.number().int().min(0, "Quota cannot be negative.").max(365, "At most 365 days.")).refine((q) => Object.keys(q).every((k) => LEAVE_TYPE_CODES.includes(k)), "Unknown leave type.").default({}),
  monthlyAccrual: z5.array(z5.enum(LEAVE_TYPE_CODES)).optional(),
  carryForward: z5.partialRecord(z5.enum(LEAVE_TYPE_CODES), z5.coerce.number().min(0).max(365)).optional(),
  carryExpiryMonth: z5.coerce.number().int().min(1).max(12).optional(),
  autoApproveMaxDays: z5.coerce.number().min(0).max(5, "At most 5 days.").optional()
});
async function updatePolicy(user, input) {
  const before = await getPolicy();
  const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== void 0));
  await Settings.updateOne({ _id: "org" }, { $set: { ...set, updatedBy: user.name, updatedById: user.id } }, { upsert: true });
  forgetPolicy();
  const after = await getPolicy();
  await record(user, { action: "SETTINGS_UPDATED", meta: { before, after } });
  await policyChanged(user.id);
  return after;
}

// src/services/balanceService.ts
var half = (n3) => Math.round(n3 * 2) / 2;
var jan1 = (year) => new Date(Date.UTC(year, 0, 1));
async function loadFacts(ids, year, excludeRequestId) {
  const [requests, adjustments, users] = await Promise.all([
    LeaveRequest.find({
      employeeId: { $in: ids },
      status: { $in: ACTIVE_STATUSES },
      fromDate: { $lt: jan1(year + 1) },
      toDate: { $gte: jan1(year - 1) },
      ...excludeRequestId ? { _id: { $ne: excludeRequestId } } : {}
    }).select("employeeId leaveType status workingDays yearSplit fromDate toDate").lean(),
    BalanceAdjustment.find({ userId: { $in: ids }, year: { $in: [year - 1, year] } }).sort({ createdAt: 1 }).lean(),
    User.find({ clerkId: { $in: ids } }).select("clerkId joinedOn createdAt").lean()
  ]);
  return new Map(ids.map((id) => {
    const u = users.find((x) => x.clerkId === id);
    return [id, {
      requests: requests.filter((r) => r.employeeId === id),
      adjustments: adjustments.filter((a) => a.userId === id),
      joinedOn: u?.joinedOn ?? null,
      since: u?.joinedOn ?? (u?.createdAt ? formatDay(u.createdAt) : null)
    }];
  }));
}
async function getBalances(employeeId, year = orgToday().getUTCFullYear(), excludeRequestId, asOf) {
  const [facts, policy] = await Promise.all([loadFacts([employeeId], year, excludeRequestId), getPolicy()]);
  return balancesFrom(facts.get(employeeId), policy, year, asOf);
}
var balancesFrom = (facts, policy, year, asOf) => LEAVE_TYPES.map((t) => compute(facts, t, policy, year, asOf));
function daysIn(r, year) {
  if (!r.yearSplit?.length) return r.fromDate.getUTCFullYear() === year ? r.workingDays : 0;
  return r.yearSplit.find((s) => s.year === year)?.days ?? 0;
}
function defaultAsOf(year) {
  const today = orgToday();
  return today.getUTCFullYear() === year ? today : today.getUTCFullYear() > year ? addDays(jan1(year + 1), -1) : jan1(year);
}
function credits(type, policy, year, asOf, joinedOn) {
  const quota = policy.quotas[type.code] ?? type.quota ?? 0;
  const joinYear = joinedOn ? Number(joinedOn.slice(0, 4)) : 0;
  if (joinYear > year) return [];
  const first = joinYear === year ? Number(joinedOn.slice(5, 7)) - 1 : 0;
  if (!policy.monthlyAccrual.includes(type.code)) {
    return [{ date: first ? new Date(Date.UTC(year, first, 1)) : jan1(year), days: half(quota * (12 - first) / 12), label: first ? "Entitlement for the rest of the year (pro-rata)" : "Yearly entitlement" }];
  }
  const list = [];
  let given = 0;
  for (let m = first; m < 12; m++) {
    const date = new Date(Date.UTC(year, m, 1));
    if (date > asOf) break;
    const total = half(quota * (m - first + 1) / 12);
    if (total > given) list.push({ date, days: total - given, label: "Earned this month" });
    given = total;
  }
  return list;
}
var sum = (xs) => xs.reduce((n3, x) => n3 + x.days, 0);
function parts(facts, type, policy, year, asOf) {
  const requests = facts.requests.filter((r) => r.leaveType === type.code);
  const adjustments = facts.adjustments.filter((a) => a.leaveType === type.code && a.year === year);
  const earned = credits(type, policy, year, asOf, facts.joinedOn);
  const cap = policy.carryForward[type.code] ?? 0;
  let carried = 0;
  if (cap > 0 && facts.since && Number(facts.since.slice(0, 4)) < year) {
    const last = year - 1;
    const unused = sum(credits(type, policy, last, addDays(jan1(year), -1), facts.joinedOn)) + sum(facts.adjustments.filter((a) => a.leaveType === type.code && a.year === last)) - requests.reduce((n3, r) => n3 + daysIn(r, last), 0);
    carried = Math.min(cap, Math.max(0, unused));
  }
  const lapseDate = new Date(Date.UTC(year, policy.carryExpiryMonth, 1));
  const usedInTime = requests.filter((r) => r.fromDate < lapseDate).reduce((n3, r) => n3 + daysIn(r, year), 0);
  const atRisk = Math.max(0, carried - usedInTime);
  const lapsed = asOf >= lapseDate ? atRisk : 0;
  return { requests, adjustments, earned, carried, lapseDate, atRisk, lapsed };
}
function compute(facts, type, policy, year, asOf = defaultAsOf(year)) {
  const p = parts(facts, type, policy, year, asOf);
  const quota = type.quota === null ? null : policy.quotas[type.code] ?? type.quota;
  const days2 = (approved) => p.requests.filter((r) => r.status === "APPROVED" === approved).reduce((n3, r) => n3 + daysIn(r, year), 0);
  const used = days2(true), pending = days2(false);
  const total = quota === null ? null : sum(p.earned) + p.carried - p.lapsed + sum(p.adjustments);
  return { code: type.code, label: type.label, quota, total, used, pending, available: total === null ? null : total - used - pending };
}
var KIND_LABEL = { COMP_OFF: "Comp-off earned", ENCASHMENT: "Encashed", CORRECTION: "Correction by HR" };
var dayFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
var n = (d, word = "day") => `${d} ${word}${d === 1 ? "" : "s"}`;
async function ledger(employeeId, code, year) {
  const type = getLeaveType(code);
  const [all, policy] = await Promise.all([loadFacts([employeeId], year), getPolicy()]);
  const facts = all.get(employeeId);
  const asOf = defaultAsOf(year);
  const p = parts(facts, type, policy, year, asOf);
  const balance = compute(facts, type, policy, year, asOf);
  const capped = balance.quota !== null;
  const lines = [];
  if (capped) {
    for (const c of p.earned) if (c.days) lines.push({ date: formatDay(c.date), label: c.label, detail: "", days: c.days, kind: "CREDIT" });
    if (p.carried) lines.push({ date: `${year}-01-01`, label: `Carried over from ${year - 1}`, detail: `At most ${n(policy.carryForward[code])}`, days: p.carried, kind: "CREDIT" });
    if (p.lapsed) lines.push({ date: formatDay(p.lapseDate), label: "Carried days lapsed", detail: "Not used in time", days: -p.lapsed, kind: "LAPSED" });
  }
  for (const a of p.adjustments) lines.push({ date: formatDay(orgToday(new Date(a.createdAt))), label: KIND_LABEL[a.kind], detail: `${a.reason} \xB7 ${a.byName}`, days: a.days, kind: "ADJUSTMENT" });
  for (const r of p.requests) {
    const days2 = daysIn(r, year);
    if (days2) lines.push({ date: formatDay(r.fromDate), label: r.status === "APPROVED" ? "Leave" : "Reserved for a request in progress", detail: "", days: -days2, kind: r.status === "APPROVED" ? "USED" : "RESERVED", requestId: String(r._id) });
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || b.days - a.days);
  let left = 0;
  const entries = lines.map((l) => ({ ...l, left: capped ? left += l.days : null }));
  const next = [];
  if (capped && policy.monthlyAccrual.includes(code) && asOf.getUTCMonth() < 11) {
    const date = new Date(Date.UTC(year, asOf.getUTCMonth() + 1, 1));
    const gain = sum(credits(type, policy, year, date, facts.joinedOn)) - sum(p.earned);
    if (gain > 0) next.push(`You earn ${n(gain)} on ${dayFmt.format(date)}.`);
  }
  if (p.atRisk && !p.lapsed) next.push(`${n(p.atRisk)} carried over from ${year - 1} will lapse after ${dayFmt.format(addDays(p.lapseDate, -1))}, so use them first.`);
  if (capped && balance.available > 0 && balance.quota > 0) {
    const cap = policy.carryForward[code] ?? 0;
    next.push(cap ? `At the end of ${year}, up to ${n(cap)} move into ${year + 1}; the rest lapse.` : `Days left at the end of ${year} do not move into ${year + 1}.`);
  }
  if (code === "COMPOFF" && !balance.total) next.push("HR adds comp-off here after you work on a holiday or weekend.");
  return { balance, year, entries, next };
}

// src/services/lockService.ts
import { Schema as Schema11, model as model11 } from "mongoose";
var lockSchema = new Schema11({ _id: String, expireAt: { type: Date, expires: 0 } });
var Lock = model11("Lock", lockSchema);
var ATTEMPTS = 10;
var WAIT_MS = 120;
async function withLock(key, fn, holdMs = 1e4) {
  for (let attempt = 1; ; attempt++) {
    try {
      await Lock.create({ _id: key, expireAt: new Date(Date.now() + holdMs) });
      break;
    } catch (err) {
      if (err.code !== 11e3) throw err;
      if (attempt === ATTEMPTS) throw new AppError("IN_PROGRESS", 409, "This is being updated right now. Please try again in a moment.");
      await new Promise((r) => setTimeout(r, WAIT_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await Lock.deleteOne({ _id: key });
  }
}
var withEmployeeLock = (employeeId, fn) => withLock(`employee:${employeeId}`, fn);

// src/services/progressService.ts
var REMINDER_GAP_MS = 24 * 36e5;
async function withProgress(requests) {
  const ids = [...new Set(requests.flatMap((r) => [r.managerId, r.hodId]))];
  const [people, { approvalSlaDays }] = await Promise.all([
    User.find({ clerkId: { $in: ids } }).select("clerkId name role").lean(),
    getPolicy()
  ]);
  const person = (id) => {
    const p = people.find((x) => x.clerkId === id);
    return { id, name: p?.name ?? "Approver", role: p?.role ?? "MANAGER" };
  };
  const today = orgToday();
  const oldest = requests.reduce((d, r) => since(r) < d ? since(r) : d, today);
  const holidays = await upcomingHolidayMap(orgToday(oldest));
  return requests.map((r) => {
    const approvers = r.requiresHod ? [person(r.managerId), person(r.hodId)] : [person(r.managerId)];
    const pending = r.status === "PENDING_MANAGER" || r.status === "PENDING_HOD";
    const started = orgToday(since(r));
    const expected = addWorkingDays(started, approvalSlaDays, holidays);
    const nudged = r.lastReminderAt ? new Date(r.lastReminderAt).getTime() + REMINDER_GAP_MS : 0;
    return {
      ...r,
      progress: {
        approvers,
        /** Whose turn it is; null once decided. */
        next: r.status === "PENDING_MANAGER" ? person(r.managerId) : r.status === "PENDING_HOD" ? person(r.hodId) : r.status === "INFO_REQUESTED" ? { id: r.employeeId, name: r.employeeName, role: "EMPLOYEE" } : null,
        daysWaiting: pending ? calendarDays(started, today) - 1 : 0,
        expectedBy: pending ? formatDay(expected) : null,
        sla: !pending ? null : expected < today ? "LATE" : expected.getTime() === today.getTime() ? "DUE_TODAY" : "ON_TRACK",
        escalated: pending && !!r.escalatedAt,
        remindAgainAt: pending && nudged > Date.now() ? new Date(nudged).toISOString() : null
      }
    };
  });
}
function since(r) {
  return new Date(r.stageSince ?? r.updatedAt ?? r.createdAt ?? addDays(orgToday(), 0));
}

// src/services/approvalService.ts
var ACTION_TO_AUDIT = { APPROVE: "APPROVED", REJECT: "REJECTED", REQUEST_INFO: "INFO_REQUESTED" };
var SORTS = {
  urgent: { fromDate: 1, _id: 1 },
  start: { fromDate: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  waiting: { stageSince: 1, _id: 1 }
};
var escapeRegex2 = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var waitingOn = (ids) => ({
  $or: [
    { managerId: { $in: ids }, status: "PENDING_MANAGER" },
    { hodId: { $in: ids }, status: "PENDING_HOD" },
    { hodId: { $in: ids }, status: "PENDING_MANAGER", escalatedAt: { $ne: null } }
  ]
});
async function queue(user, query) {
  const ids = [user.id, ...(await actsFor(user.id)).map((d) => d.id)];
  const base = query.scope === "pending" ? waitingOn(ids) : { $or: [{ managerId: { $in: ids } }, { hodId: { $in: ids } }] };
  const own = { employeeId: { $ne: user.id } };
  const filter = { ...base, ...own };
  if (query.q) filter.employeeName = new RegExp(escapeRegex2(query.q), "i");
  if (query.type) filter.leaveType = query.type;
  if (query.team) filter.department = query.team;
  if (query.from) filter.toDate = { $gte: parseDay(query.from) };
  if (query.to) filter.fromDate = { $lte: parseDay(query.to) };
  if (query.status) filter.$and = [{ status: { $in: query.status === "OPEN" ? OPEN_STATUSES : query.status.split(",") } }];
  const sort = SORTS[query.sort ?? (query.scope === "pending" ? "urgent" : "newest")];
  const [requests, total, teams, waiting] = await Promise.all([
    LeaveRequest.find(filter).sort(sort).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    LeaveRequest.countDocuments(filter),
    LeaveRequest.distinct("department", { ...base, ...own }),
    LeaveRequest.countDocuments({ ...waitingOn(ids), ...own })
  ]);
  const items = await Promise.all((await withProgress(requests)).map((r) => withInsights(r, user)));
  return { items, total, page: query.page, pageSize: query.pageSize, teams: teams.filter(Boolean).sort(), waiting };
}
async function withInsights(request, user) {
  const covering2 = await actsFor(user.id);
  const ids = [user.id, ...covering2.map((d) => d.id)];
  const [coverage, balances, clashes] = await Promise.all([
    coverageFor(request),
    getBalances(request.employeeId, new Date(request.fromDate).getUTCFullYear(), void 0, new Date(request.fromDate)),
    LeaveRequest.find({
      _id: { $ne: request._id },
      managerId: request.managerId,
      employeeId: { $ne: request.employeeId },
      status: { $in: ACTIVE_STATUSES },
      fromDate: { $lte: request.toDate },
      toDate: { $gte: request.fromDate }
    }).select("employeeName fromDate toDate status").lean()
  ]);
  const balance = balances.find((b) => b.code === request.leaveType);
  const after = balance?.available ?? null;
  const holder = request.status === "PENDING_MANAGER" ? request.managerId : request.status === "PENDING_HOD" ? request.hodId : "";
  const myTurn = request.employeeId !== user.id && ids.includes(holder);
  return {
    ...request,
    insights: { balance: balance ?? null, balanceAfterApproval: after, teamClashes: clashes, coverage },
    myTurn,
    /** Set when this person decides in someone else's place. */
    onBehalfOf: myTurn && holder !== user.id ? covering2.find((d) => d.id === holder)?.name ?? null : null,
    canOverride: canOverride(request, user.id),
    /** Nothing to read or weigh up: short, no document, nobody else off, enough balance. */
    quickApprove: myTurn && request.status === "PENDING_MANAGER" && !request.requiresHod && request.documentIds.length === 0 && clashes.length === 0 && coverage.level === "LOW" && (after === null || after >= 0)
  };
}
async function act(user, id, input) {
  const { employeeId } = await getVisible(user, id);
  return withEmployeeLock(employeeId, () => actUnlocked(user, id, input));
}
async function actUnlocked(user, id, input) {
  const request = await getVisible(user, id);
  if (request.employeeId === user.id) throw new AppError("SELF_APPROVAL", 403, "You cannot approve or reject your own leave.");
  const holder = request.status === "PENDING_HOD" ? request.hodId : request.managerId;
  const delegator = holder === user.id ? void 0 : (await actsFor(user.id)).find((d) => d.id === holder);
  const next = transition(request, input.action, delegator ?? user, input.comment, void 0, input.override);
  if (next.status === "APPROVED") await assertBalance(request);
  const override = user.id !== holder && !delegator;
  const updated = await applyTransition(request, next, { lastComment: input.comment });
  await record(user, {
    requestId: request._id,
    action: next.status === "PENDING_HOD" ? "APPROVED_BY_MANAGER" : ACTION_TO_AUDIT[input.action],
    fromStatus: request.status,
    toStatus: next.status,
    comment: input.comment,
    meta: override ? { override: true } : delegator ? { onBehalfOf: delegator.name } : {}
  });
  await leaveDecided(updated, user.name, input.comment);
  return updated;
}
async function bulkApprove(user, ids) {
  const results = [];
  for (const id of ids) {
    let employeeName;
    try {
      const request = await getVisible(user, id);
      employeeName = request.employeeName;
      if (!(await withInsights(request, user)).quickApprove) throw new AppError("NEEDS_REVIEW", 409, "Open this one to review it before deciding.");
      await act(user, id, { action: "APPROVE", comment: "", override: false });
      results.push({ id, ok: true, employeeName });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ id, ok: false, employeeName, message: err.message });
    }
  }
  return { results };
}

// src/services/peopleService.ts
var visiblePeople = (viewer) => isDemoAddress(viewer.email) ? { email: DEMO_EMAIL } : {};
var text2 = z6.string().trim().max(80).optional().default("");
var peopleQuerySchema = z6.object({
  q: text2,
  role: text2,
  department: text2,
  managerId: text2,
  status: z6.enum(["active", "inactive", "noteam", "all"]).catch("active"),
  ...pageSchema
});
async function listPeople(viewer, query) {
  const and = [visiblePeople(viewer)];
  if (query.q) {
    const rx = new RegExp(escapeRegex2(query.q), "i");
    and.push({ $or: [{ name: rx }, { email: rx }, { employeeCode: rx }, { jobTitle: rx }] });
  }
  if (query.role) and.push({ role: query.role });
  if (query.department) and.push({ department: query.department });
  if (query.managerId) and.push({ managerId: query.managerId });
  if (query.status === "active") and.push({ active: { $ne: false } });
  if (query.status === "inactive") and.push({ active: false });
  if (query.status === "noteam") and.push({ active: { $ne: false }, role: { $in: ["EMPLOYEE", "MANAGER"] }, managerId: null });
  const filter = { $and: and };
  const [people, total, leads] = await Promise.all([
    User.find(filter).sort({ name: 1, _id: 1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    User.countDocuments(filter),
    User.find({ ...visiblePeople(viewer), role: { $in: ["MANAGER", "ADMIN"] }, active: { $ne: false } }).select("clerkId name role department").sort({ name: 1 }).lean()
  ]);
  const nameOf = new Map(leads.map((l) => [l.clerkId, l.name]));
  return {
    items: people.map((p) => ({ ...toCurrentUser(p), active: p.active !== false, managerName: p.managerId ? nameOf.get(p.managerId) ?? null : null })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    leads: leads.map((l) => ({ id: l.clerkId, name: l.name, role: l.role, department: l.department }))
  };
}
var departmentSchema2 = z6.object({ name: z6.string().trim().min(2, "Give the department a name.").max(60) });
var staffingSchema = z6.object({ minPresent: z6.coerce.number().int().min(0).max(1e3) });
async function listDepartments(viewer) {
  const [saved, people] = await Promise.all([
    Department.find().lean(),
    User.find({ ...visiblePeople(viewer), active: { $ne: false } }).select("name role department").lean()
  ]);
  const names = /* @__PURE__ */ new Set([...saved.map((d) => d.name), ...people.map((p) => p.department ?? "Unassigned")]);
  return [...names].sort().map((name) => {
    const members = people.filter((p) => (p.department ?? "Unassigned") === name);
    return { name, minPresent: saved.find((d) => d.name === name)?.minPresent ?? 0, people: members.length, managers: members.filter((m) => m.role === "MANAGER").map((m) => m.name) };
  });
}
var exists = async (name) => !!await Department.exists({ name }) || !!await User.exists({ department: name });
async function addDepartment(actor, name) {
  if (await exists(name)) throw new AppError("DEPARTMENT_EXISTS", 409, `There is already a department called ${name}.`, { name: "Already exists" });
  await Department.create({ name });
  await record(actor, { action: "DEPARTMENT_ADDED", meta: { target: name } });
  return { name };
}
async function renameDepartment(actor, from, to) {
  if (!await exists(from)) throw new AppError("NOT_FOUND", 404, "Department not found.");
  if (from === to) return { name: to };
  if (await exists(to)) throw new AppError("DEPARTMENT_EXISTS", 409, `There is already a department called ${to}.`, { name: "Already exists" });
  await Department.updateOne({ name: from }, { $set: { name: to } }, { upsert: true });
  await Promise.all([User, Invite, LeaveRequest].map((m) => m.updateMany({ department: from }, { $set: { department: to } })));
  await record(actor, { action: "DEPARTMENT_RENAMED", meta: { target: to, before: { name: from }, after: { name: to } } });
  return { name: to };
}
async function setStaffing(actor, name, minPresent) {
  if (!await exists(name)) throw new AppError("NOT_FOUND", 404, "Department not found.");
  const before = await Department.findOneAndUpdate({ name }, { $set: { minPresent } }, { upsert: true }).lean();
  await record(actor, { action: "STAFFING_CHANGED", meta: { target: name, before: { minPresent: before?.minPresent ?? 0 }, after: { minPresent } } });
  return { name, minPresent };
}
async function removeDepartment(actor, name) {
  const people = await User.countDocuments({ department: name });
  if (people) throw new AppError("DEPARTMENT_IN_USE", 409, `${name} still has ${people} ${people === 1 ? "person" : "people"}. Move them to another department first.`);
  const gone = await Department.findOneAndDelete({ name });
  if (!gone) throw new AppError("NOT_FOUND", 404, "Department not found.");
  await record(actor, { action: "DEPARTMENT_REMOVED", meta: { target: name } });
  return { ok: true };
}

// src/services/coverageService.ts
var offOn = (day3, leaves) => new Set(leaves.filter((l) => l.fromDate <= day3 && l.toDate >= day3).map((l) => l.employeeId));
var dayFmt2 = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
async function coverageFor(r) {
  const [team, dept] = await Promise.all([
    User.find({ managerId: r.managerId, active: { $ne: false } }).select("clerkId location").lean(),
    Department.findOne({ name: r.department }).lean()
  ]);
  const size = Math.max(team.length, 1);
  const from = new Date(r.fromDate), to = new Date(r.toDate);
  const ids = team.map((t) => t.clerkId);
  const others = await LeaveRequest.find({
    _id: { $ne: r._id },
    employeeId: { $in: ids.filter((id) => id !== r.employeeId) },
    status: { $in: ACTIVE_STATUSES },
    fromDate: { $lte: addDays(to, 21) },
    toDate: { $gte: addDays(from, -21) }
  }).select("employeeId fromDate toDate").lean();
  const own = await LeaveRequest.find({ _id: { $ne: r._id }, employeeId: r.employeeId, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: addDays(from, -21) } }).select("employeeId fromDate toDate").lean();
  const holidays = await holidayMap(addDays(from, -21), addDays(to, 21), team.find((t) => t.clerkId === r.employeeId)?.location);
  const worst = (start, end) => {
    let top = { off: 0, day: start };
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (isWeekend(d) || holidays.has(formatDay(d))) continue;
      const off = offOn(d, others).size + 1;
      if (off > top.off) top = { off, day: d };
    }
    return top;
  };
  const now = worst(from, to);
  const need = dept?.minPresent ?? 0;
  const deptPeople = need ? await User.find({ department: r.department, active: { $ne: false } }).select("clerkId").lean() : [];
  const deptOff = need ? await LeaveRequest.distinct("employeeId", { _id: { $ne: r._id }, employeeId: { $in: deptPeople.map((p) => p.clerkId) }, status: { $in: ACTIVE_STATUSES }, fromDate: { $lte: now.day }, toDate: { $gte: now.day } }) : [];
  const present = deptPeople.length - (/* @__PURE__ */ new Set([...deptOff, r.employeeId])).size;
  const short = need > 0 && present < need;
  const level = short || size > 2 && now.off / size > 0.5 ? "HIGH" : now.off > 1 ? "MEDIUM" : "LOW";
  const parts2 = [now.off === 1 ? "Nobody else in the team is off on these days." : `On ${dayFmt2.format(now.day)}, ${now.off} of ${size} people in the team would be off.`];
  if (short) parts2.push(`${r.department} would have ${Math.max(present, 0)} people in and needs at least ${need}.`);
  let suggestion = null;
  if (level !== "LOW") {
    const length = calendarDays(from, to) - 1;
    const wanted = breakdown(from, to, holidays).working;
    const shifts = Array.from({ length: 42 }, (_, i) => (i % 2 ? -1 : 1) * (Math.floor(i / 2) + 1)).filter((s) => Math.abs(s) <= 21);
    for (const s of shifts) {
      const a = addDays(from, s), b = addDays(a, length);
      if (a <= orgToday() || breakdown(a, b, holidays).working !== wanted || isWeekend(a) || holidays.has(formatDay(a))) continue;
      if (worst(a, b).off < now.off && worst(a, b).off === 1 && !own.some((o) => o.fromDate <= b && o.toDate >= a)) {
        suggestion = { from: formatDay(a), to: formatDay(b) };
        break;
      }
    }
  }
  return { level, text: parts2.join(" "), off: now.off, team: size, suggestion };
}
var monthSchema = z7.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use the format YYYY-MM.");
var calendarQuerySchema = z7.object({ month: monthSchema, department: z7.string().max(80).optional().default(""), location: z7.string().max(80).optional().default("") });
var monthRange = (month) => {
  const from = parseDay(`${month}-01`);
  return { from, to: addDays(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1)), -1) };
};
async function calendar(viewer, query) {
  const { from, to } = monthRange(query.month);
  const everyone = can(viewer.role, "people.manage");
  const scope = everyone ? visiblePeople(viewer) : { $or: [{ clerkId: viewer.id }, { managerId: viewer.role === "MANAGER" ? viewer.id : viewer.managerId ?? "-" }] };
  const all = await User.find({ $and: [scope, { active: { $ne: false }, role: { $ne: "SYSADMIN" } }] }).select("clerkId name department location role").sort({ department: 1, name: 1 }).lean();
  const people = all.filter((p) => (!query.department || p.department === query.department) && (!query.location || p.location === query.location));
  const [leaves, holidays, blackouts, departments] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: people.map((p) => p.clerkId) }, status: { $in: ACTIVE_STATUSES }, fromDate: { $lte: to }, toDate: { $gte: from } }).sort({ fromDate: 1 }).lean(),
    holidayMap(from, to, query.location || viewer.location),
    Blackout.find({ from: { $lte: formatDay(to) }, to: { $gte: formatDay(from) } }).lean(),
    Department.find({ minPresent: { $gt: 0 } }).lean()
  ]);
  const days2 = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = formatDay(d);
    const working = !isWeekend(d) && !holidays.has(key);
    const off = working ? offOn(d, leaves) : /* @__PURE__ */ new Set();
    const short = !working || !everyone || query.location ? [] : departments.map((dep) => {
      const members = people.filter((p) => p.department === dep.name);
      return { name: dep.name, present: members.filter((m) => !off.has(m.clerkId)).length, need: dep.minPresent, size: members.length };
    }).filter((x) => x.size > 0 && x.present < x.need);
    const share = people.length ? off.size / people.length : 0;
    days2.push({
      date: key,
      weekend: isWeekend(d),
      holiday: holidays.get(key) ?? null,
      blackout: blackouts.find((b) => b.from <= key && b.to >= key && (!b.department || people.some((p) => p.department === b.department)))?.name ?? null,
      off: off.size,
      level: !working ? null : short.length || share > 0.5 ? "HIGH" : share > 0.25 ? "MEDIUM" : "LOW",
      short: short.map(({ name, present, need }) => ({ name, present, need }))
    });
  }
  return {
    month: query.month,
    days: days2,
    people: people.map((p) => ({
      id: p.clerkId,
      name: p.name,
      department: p.department,
      location: p.location,
      leaves: leaves.filter((l) => l.employeeId === p.clerkId).map((l) => {
        const involved = [l.employeeId, l.managerId, l.hodId].includes(viewer.id);
        return { from: formatDay(l.fromDate), to: formatDay(l.toDate), halfDay: l.halfDay ?? null, approved: l.status === "APPROVED", leaveType: involved ? l.leaveType : null, requestId: involved ? String(l._id) : null };
      })
    })),
    departments: [...new Set(all.map((p) => p.department ?? "Unassigned"))].sort(),
    locations: [...new Set(all.map((p) => p.location).filter(Boolean))].sort()
  };
}
async function planner(user) {
  const today = orgToday();
  const end = addDays(today, 240);
  const holidays = await holidayMap(today, end, user.location);
  const isOff = (d) => isWeekend(d) || holidays.has(formatDay(d));
  const [own, team] = await Promise.all([
    LeaveRequest.find({ employeeId: user.id, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: today } }).select("fromDate toDate").lean(),
    user.managerId ? LeaveRequest.find({ managerId: user.managerId, employeeId: { $ne: user.id }, status: { $in: ACTIVE_STATUSES }, toDate: { $gte: today } }).select("employeeId fromDate toDate").lean() : []
  ]);
  const plans = [];
  for (const [date, name] of [...holidays].sort()) {
    const h = parseDay(date);
    if (h <= addDays(today, 1) || isWeekend(h)) continue;
    let best = null;
    for (let back = 0; back <= 8; back++) for (let ahead = 0; ahead <= 8; ahead++) {
      const from2 = addDays(h, -back), to2 = addDays(h, ahead);
      if (!(isOff(from2) && isOff(to2)) || isOff(addDays(from2, -1)) || isOff(addDays(to2, 1)) || from2 <= today) continue;
      const leave2 = [];
      for (let d = from2; d <= to2; d = addDays(d, 1)) if (!isOff(d)) leave2.push(d);
      const length = back + ahead + 1;
      if (leave2.length > 4 || length < 3) continue;
      const score = length - leave2.length * 1.9;
      if (!best || score > best.score) best = { from: from2, to: to2, leave: leave2, score };
    }
    if (!best || own.some((o) => o.fromDate <= best.to && o.toDate >= best.from)) continue;
    const { from, to, leave } = best;
    if (plans.some((p) => p.from === formatDay(from))) continue;
    plans.push({
      holiday: name,
      date,
      from: formatDay(from),
      to: formatDay(to),
      daysOff: calendarDays(from, to),
      leaveDays: leave.length,
      apply: leave.length ? { from: formatDay(leave[0]), to: formatDay(leave.at(-1)) } : null,
      teamOff: new Set(team.filter((l) => leave.some((d) => l.fromDate <= d && l.toDate >= d)).map((l) => l.employeeId)).size
    });
  }
  return plans.slice(0, 6);
}
var dayText = z7.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
var blackoutSchema = z7.object({ from: dayText, to: dayText, name: z7.string().trim().min(2, "Say why, e.g. Release week.").max(60), department: z7.string().trim().max(60).nullable().default(null).transform((v) => v || null) }).refine((v) => v.to >= v.from, { path: ["to"], message: "The last day must be on or after the first." });
var listBlackouts = () => Blackout.find({ to: { $gte: formatDay(orgToday()) } }).sort({ from: 1 }).lean();
async function addBlackout(actor, input) {
  const b = await Blackout.create(input);
  await record(actor, { action: "BLACKOUT_ADDED", meta: { target: input.name, before: {}, after: input } });
  return b.toObject();
}
async function removeBlackout(actor, id) {
  const gone = await Blackout.findByIdAndDelete(id).lean().catch(() => null);
  if (!gone) throw new AppError("NOT_FOUND", 404, "Blocked dates not found.");
  await record(actor, { action: "BLACKOUT_REMOVED", meta: { target: gone.name } });
  return { ok: true };
}

// src/services/documentService.ts
import { Types as Types2 } from "mongoose";

// src/models/Document.ts
import { Schema as Schema12, model as model12 } from "mongoose";
var documentSchema = new Schema12(
  {
    ownerId: { type: String, required: true, index: true },
    requestId: { type: Schema12.Types.ObjectId, ref: "LeaveRequest", default: null },
    filename: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    /** An approver confirmed they read it and it supports the request. */
    verifiedBy: { type: String, default: null },
    verifiedAt: { type: Date, default: null },
    data: { type: Buffer, required: true, select: false }
  },
  { timestamps: true }
);
var LeaveDocument = model12("Document", documentSchema);

// src/services/documentService.ts
var ALLOWED_MIME = ["application/pdf", "image/png", "image/jpeg"];
var MAX_BYTES = 4 * 1024 * 1024;
function sniffType(buf) {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return "image/jpeg";
  return null;
}
async function upload(user, file) {
  if (!file) throw new AppError("FILE_REQUIRED", 400, "Please choose a file to upload.");
  if (!ALLOWED_MIME.includes(file.mimetype) || sniffType(file.buffer) !== file.mimetype) {
    throw new AppError("UNSUPPORTED_FILE", 415, "Only real PDF, PNG or JPG files are allowed.");
  }
  const doc = await LeaveDocument.create({
    ownerId: user.id,
    filename: file.originalname.slice(0, 120),
    mimeType: file.mimetype,
    size: file.size,
    data: file.buffer
  });
  await record(user, { action: "DOCUMENT_UPLOADED", meta: { documentId: doc.id, filename: doc.filename } });
  return { id: doc.id, filename: doc.filename, mimeType: doc.mimeType, size: doc.size };
}
async function assertOwned(user, ids) {
  if (ids.length === 0) return;
  const count2 = await LeaveDocument.countDocuments({ _id: { $in: ids }, ownerId: user.id });
  if (count2 !== ids.length) {
    throw new AppError("INVALID_DOCUMENT", 400, "One of the attached documents could not be found. Please upload it again.");
  }
}
async function linkToRequest(ids, requestId) {
  if (ids.length === 0) return;
  await LeaveDocument.updateMany({ _id: { $in: ids } }, { $set: { requestId } });
}
async function download(user, id) {
  if (!Types2.ObjectId.isValid(id)) throw notFound("Document");
  const doc = await LeaveDocument.findById(id).select("+data");
  if (!doc) throw notFound("Document");
  if (doc.ownerId !== user.id) {
    const request = doc.requestId ? await LeaveRequest.findById(doc.requestId).lean() : null;
    const isApprover = request && await isApproverOf(user, request);
    if (!isApprover) throw notFound("Document");
  }
  await record(user, { requestId: doc.requestId, action: "DOCUMENT_VIEWED", meta: { documentId: doc.id, filename: doc.filename } });
  return doc;
}
async function verify(user, id) {
  const doc = Types2.ObjectId.isValid(id) ? await LeaveDocument.findById(id).lean() : null;
  const request = doc?.requestId ? await LeaveRequest.findById(doc.requestId).lean() : null;
  if (!doc || !request || request.employeeId === user.id || !await isApproverOf(user, request)) throw notFound("Document");
  await LeaveDocument.updateOne({ _id: id }, { $set: { verifiedBy: user.name, verifiedAt: /* @__PURE__ */ new Date() } });
  await record(user, { requestId: doc.requestId, action: "DOCUMENT_VERIFIED", meta: { documentId: id, filename: doc.filename } });
  return { ok: true };
}
var isApproverOf = async (user, r) => [user.id, ...(await actsFor(user.id)).map((d) => d.id)].some((x) => x === r.managerId || x === r.hodId);
async function listMeta(ids) {
  return LeaveDocument.find({ _id: { $in: ids } }).select("filename mimeType size createdAt verifiedBy verifiedAt").lean();
}

// src/services/approverService.ts
async function resolveApprovers(user) {
  if (user.managerId && user.managerId !== user.id) {
    const hodId = user.hodId && user.hodId !== user.id ? user.hodId : user.managerId;
    return { managerId: user.managerId, hodId };
  }
  if (user.role !== "ADMIN") {
    throw new AppError("NO_TEAM", 422, "Join a team first: once your manager accepts you, you can apply for leave.");
  }
  const others = await User.find({ role: { $in: ["ADMIN", "SYSADMIN"] }, clerkId: { $ne: user.id }, active: { $ne: false } }).select("clerkId role email").sort({ role: 1, createdAt: 1 }).lean();
  const peer = others.find((o) => isDemoAddress(o.email) === isDemoAddress(user.email));
  if (!peer) throw new AppError("NO_APPROVER", 422, "There is nobody else who can approve your leave yet. Add another admin first.");
  return { managerId: peer.clerkId, hodId: peer.clerkId };
}

// src/services/leaveService.ts
var dayFmt3 = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
var count = (n3, word) => `${n3} ${word}${n3 === 1 ? "" : "s"}`;
var rangeText = (from, to) => +from === +to ? dayFmt3.format(from) : `${dayFmt3.format(from)} to ${dayFmt3.format(to)}`;
async function assess(user, input, editing) {
  const type = getLeaveType(input.leaveType);
  const from = parseDay(input.fromDate);
  const to = parseDay(input.toDate);
  const policy = await getPolicy();
  const problems = [];
  const problem = (...args) => problems.push(new AppError(...args));
  if (to < from) throw new AppError("VALIDATION", 400, "The end date must be on or after the start date.", { toDate: "Before the start date" });
  if (calendarDays(from, to) > 365) throw new AppError("TOO_LONG", 400, "A single request can be at most one year long.", { toDate: "Too long" });
  const full = breakdown(from, to, await holidayMap(from, to, user.location));
  const days2 = input.halfDay ? halved(full) : full;
  const keepsStart = editing && +new Date(editing.fromDate) === +from;
  if (!keepsStart && from < addDays(orgToday(), -type.backdateDays)) {
    const hint = type.backdateDays ? ` ${type.label} can start at most ${type.backdateDays} days ago.` : "";
    problem("DATE_IN_PAST", 400, `The start date is in the past.${hint}`, { fromDate: "Too far in the past" });
  }
  if (days2.working === 0) {
    const why = !days2.holidays.length ? "fall on a weekend" : days2.weekend ? "are all weekends and holidays" : days2.holidays.length === 1 ? `fall on a holiday (${days2.holidays[0].name})` : "are all holidays";
    problem("NO_WORKING_DAYS", 422, `These dates ${why}, so no leave is needed.`);
  }
  if (type.code === "RESTRICTED") {
    const choices = await optionalHolidays(orgToday(), addDays(orgToday(), 365), user.location);
    if (days2.calendar > 1 || !choices.some((c) => c.date === input.fromDate)) {
      const list = choices.filter((c) => c.date >= formatDay(orgToday()) && !isWeekend(parseDay(c.date))).slice(0, 4).map((c) => `${c.name} (${dayFmt3.format(parseDay(c.date))})`).join(", ");
      problem("NOT_RESTRICTED_HOLIDAY", 422, `Choose one restricted holiday from the calendar${list ? `: ${list}` : ""}.`);
    }
  }
  if (!type.protected && !type.backdateDays) {
    const blocked = await Blackout.findOne({ from: { $lte: input.toDate }, to: { $gte: input.fromDate }, department: { $in: [null, user.department] } }).lean();
    if (blocked) problem("BLACKOUT", 422, `Planned leave is not possible from ${rangeText(parseDay(blocked.from), parseDay(blocked.to))}: ${blocked.name}. Please choose other dates or talk to your manager.`);
  }
  const overlapping = await LeaveRequest.find({
    employeeId: user.id,
    status: { $in: ACTIVE_STATUSES },
    fromDate: { $lte: to },
    toDate: { $gte: from },
    ...editing ? { _id: { $ne: editing._id } } : {}
  }).select("fromDate toDate status leaveType halfDay").sort({ fromDate: 1 }).lean();
  const conflicts = overlapping.filter((c) => !(input.halfDay && c.halfDay && c.halfDay !== input.halfDay));
  if (conflicts.length) {
    const list = conflicts.map((c) => `${rangeText(c.fromDate, c.toDate)} (${label(c.status)})`).join(", ");
    problem("OVERLAP", 409, `You already have leave that overlaps these dates: ${list}.`, { fromDate: "Overlaps other leave" });
  }
  const balances = [];
  for (const { year, days: needed } of days2.byYear) {
    const b = (await getBalances(user.id, year, editing?._id, year === to.getUTCFullYear() ? to : void 0)).find((x) => x.code === input.leaveType);
    balances.push({ year, needed, available: b.available, after: b.available === null ? null : b.available - needed });
    if (b.available !== null && needed > b.available) {
      problem("INSUFFICIENT_BALANCE", 422, `Not enough ${b.label.toLowerCase()} for ${year}: you need ${count(needed, "working day")} but have ${Math.max(b.available, 0)} left.`);
    }
  }
  const approvers = await resolveApprovers(user).catch((err) => {
    if (!(err instanceof AppError)) throw err;
    problems.push(err);
    return null;
  });
  const long = isLongLeave(days2.calendar, policy.longLeaveThresholdDays);
  const limit = policy.longLeaveThresholdDays;
  const daysOff = days2.weekend + days2.holidays.length;
  const span = `${count(days2.calendar, "consecutive day")}${days2.calendar > 1 && daysOff ? ` (weekends and holidays count towards this)` : ""}`;
  const requiresHod = !!approvers && long && approvers.managerId !== approvers.hodId;
  const documentNeeded = needsDocument(type, days2.calendar, limit);
  return {
    days: days2,
    conflicts,
    balances,
    approvers,
    requiresHod,
    routeReason: requiresHod ? `This spans ${span}, more than the limit of ${limit}, so the HOD approves after your manager.` : long ? `This spans ${span}, but you have a single approver, so one approval is enough.` : `This spans ${span}, within the limit of ${limit}, so one approval is enough.`,
    documentNeeded,
    documentReason: !documentNeeded ? null : type.documentAlways ? `${type.label} needs a supporting document.` : `Leave longer than ${limit} consecutive days needs a supporting document.`,
    problems
  };
}
async function preview(user, input) {
  const editing = input.requestId ? await getOwn(user, input.requestId) : void 0;
  const { approvers, problems, ...a } = await assess(user, input, editing);
  const route = approvers ? (await withProgress([{ ...approvers, requiresHod: a.requiresHod, status: "PENDING_MANAGER" }]))[0].progress.approvers : [];
  return { ...a, route, problems: problems.map((p) => ({ code: p.code, message: p.message })) };
}
async function validated(user, input, editing) {
  const a = await assess(user, input, editing);
  const noTeam = a.problems.find((p) => p.code === "NO_TEAM" || p.code === "NO_APPROVER");
  if (noTeam) throw noTeam;
  if (a.problems[0] && a.problems[0].status === 400) throw a.problems[0];
  if (a.days.working > 0 && a.documentNeeded && input.documentIds.length === 0) {
    throw new AppError("DOCUMENT_REQUIRED", 422, a.documentReason, { documentIds: "Required" });
  }
  await assertOwned(user, input.documentIds);
  if (a.problems[0]) throw a.problems[0];
  return {
    ...a.approvers,
    leaveType: input.leaveType,
    fromDate: parseDay(input.fromDate),
    toDate: parseDay(input.toDate),
    calendarDays: a.days.calendar,
    workingDays: a.days.working,
    yearSplit: a.days.byYear,
    holidays: a.days.holidays,
    halfDay: a.days.working === 0.5 ? input.halfDay : null,
    reason: input.reason,
    documentIds: input.documentIds,
    requiresHod: a.requiresHod
  };
}
function submit(user, input) {
  return withEmployeeLock(user.id, async () => {
    const fields = await validated(user, input);
    const request = await LeaveRequest.create({
      ...fields,
      employeeId: user.id,
      employeeName: user.name,
      employeeEmail: user.email,
      department: user.department,
      status: "PENDING_MANAGER",
      stage: "MANAGER"
    });
    await linkToRequest(input.documentIds, request._id);
    await record(user, { requestId: request._id, action: "SUBMITTED", toStatus: "PENDING_MANAGER", comment: input.reason });
    const saved = request.toObject();
    if (await isLowRisk(saved)) {
      const approved = await applyTransition(saved, { status: "APPROVED", stage: "MANAGER" });
      await record(SYSTEM, { requestId: saved._id, action: "APPROVED", fromStatus: "PENDING_MANAGER", toStatus: "APPROVED", meta: { auto: true } });
      await autoApproved(approved);
      return approved;
    }
    await leaveSubmitted(saved);
    return saved;
  });
}
async function isLowRisk(r) {
  const { autoApproveMaxDays } = await getPolicy();
  if (!autoApproveMaxDays || !["ANNUAL", "CASUAL"].includes(r.leaveType) || r.workingDays > autoApproveMaxDays || r.requiresHod || r.documentIds.length) return false;
  return (await coverageFor(r)).level === "LOW";
}
var editable = (r) => ({
  leaveType: r.leaveType,
  dates: rangeText(new Date(r.fromDate), new Date(r.toDate)),
  workingDays: r.workingDays,
  halfDay: r.halfDay ?? null,
  approval: r.requiresHod ? "Manager and HOD" : "Manager only",
  reason: r.reason,
  documents: r.documentIds.length
});
function edit2(user, id, input) {
  return withEmployeeLock(user.id, async () => {
    const request = await getOwn(user, id);
    const next = transition(request, "EDIT", user);
    const fields = await validated(user, input, request);
    const updated = await applyTransition(request, next, { ...fields, lastComment: "", escalatedAt: null, lastReminderAt: null, stageSince: /* @__PURE__ */ new Date() });
    await linkToRequest(input.documentIds, request._id);
    await record(user, {
      requestId: request._id,
      action: "EDITED",
      fromStatus: request.status,
      toStatus: next.status,
      meta: { before: editable(request), after: editable(updated) }
    });
    await leaveSubmitted(updated, true);
    return updated;
  });
}
async function assertBalance(request) {
  const split = request.yearSplit?.length ? request.yearSplit : [{ year: new Date(request.fromDate).getUTCFullYear(), days: request.workingDays }];
  for (const { year, days: days2 } of split) {
    const balance = (await getBalances(request.employeeId, year, request._id, year === new Date(request.toDate).getUTCFullYear() ? new Date(request.toDate) : void 0)).find((b) => b.code === request.leaveType);
    if (!balance || balance.available === null || days2 <= balance.available) continue;
    throw new AppError("INSUFFICIENT_BALANCE", 422, `${request.employeeName} does not have enough ${balance.label.toLowerCase()} for ${year}: this needs ${count(days2, "working day")} and ${Math.max(balance.available, 0)} are left.`);
  }
}
async function listMine(user, status) {
  const filter = { employeeId: user.id };
  if (status) filter.status = { $in: status.split(",") };
  return withProgress(await LeaveRequest.find(filter).sort({ createdAt: -1 }).lean());
}
async function getVisible(user, id) {
  if (!Types3.ObjectId.isValid(id)) throw notFound();
  const request = await LeaveRequest.findById(id).lean();
  if (!request) throw notFound();
  if (![request.employeeId, request.managerId, request.hodId].includes(user.id)) {
    const covering2 = (await actsFor(user.id)).some((d) => d.id === request.managerId || d.id === request.hodId);
    if (!covering2) throw notFound();
  }
  return request;
}
async function getOwn(user, id) {
  const request = await getVisible(user, id);
  if (request.employeeId !== user.id) throw notFound();
  return request;
}
async function getDetail(user, id) {
  const request = await getVisible(user, id);
  const [history, documents, [decorated]] = await Promise.all([
    timeline(request._id),
    listMeta(request.documentIds),
    withProgress([request])
  ]);
  return { request: decorated, timeline: history, documents };
}
async function applyTransition(request, next, extra = {}) {
  const reachedSomeoneNew = next.status !== request.status && next.status.startsWith("PENDING");
  const updated = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, version: request.version, status: request.status },
    {
      $set: { status: next.status, stage: next.stage, ...reachedSomeoneNew ? { stageSince: /* @__PURE__ */ new Date(), escalatedAt: null, lastReminderAt: null } : {}, ...extra },
      $inc: { version: 1 }
    },
    { returnDocument: "after" }
  ).lean();
  if (!updated) {
    throw new AppError("STALE", 409, "Someone else just updated this request. Please refresh to see the latest status.");
  }
  return updated;
}
function cancel2(user, id) {
  return withEmployeeLock(user.id, async () => {
    const request = await getVisible(user, id);
    const { cancelNoticeDays } = await getPolicy();
    const daysUntilStart = calendarDays(orgToday(), new Date(request.fromDate)) - 1;
    const next = transition(request, "CANCEL", user, void 0, { daysUntilStart, noticeDays: cancelNoticeDays });
    const updated = await applyTransition(request, next);
    const wasApproved = request.status === "APPROVED";
    await record(user, { requestId: request._id, action: wasApproved ? "WITHDRAWN" : "CANCELLED", fromStatus: request.status, toStatus: next.status });
    if (wasApproved) await leaveWithdrawn(updated);
    return updated;
  });
}
async function respond2(user, id, input) {
  const request = await getVisible(user, id);
  const next = transition(request, "RESPOND", user);
  await assertOwned(user, input.documentIds);
  const allDocs = [...request.documentIds.map(String), ...input.documentIds];
  const updated = await applyTransition(request, next, { documentIds: allDocs });
  await linkToRequest(input.documentIds, request._id);
  await record(user, {
    requestId: request._id,
    action: "INFO_PROVIDED",
    fromStatus: request.status,
    toStatus: next.status,
    comment: input.comment,
    meta: { documentIds: input.documentIds }
  });
  await infoProvided(updated, input.comment);
  return updated;
}
var handoverSchema = z8.object({
  coverId: z8.string().min(1, "Choose who covers for you."),
  items: z8.array(z8.object({ text: z8.string().trim().min(1).max(200), done: z8.boolean().default(false) })).max(20, "Keep it to 20 items.")
});
async function coverOptions(user) {
  if (!user.managerId && user.role === "EMPLOYEE") return [];
  const people = await User.find({ clerkId: { $ne: user.id }, active: { $ne: false }, $or: [{ managerId: user.managerId ?? "-" }, { clerkId: user.managerId }, { managerId: user.id }] }).select("clerkId name").sort({ name: 1 }).lean();
  return people.map((p) => ({ id: p.clerkId, name: p.name }));
}
async function saveHandover(user, id, input) {
  const request = await getOwn(user, id);
  if (!ACTIVE_STATUSES.includes(request.status)) throw new AppError("NOT_ACTIVE", 409, "This leave is not going ahead, so there is nothing to hand over.");
  const cover = (await coverOptions(user)).find((c) => c.id === input.coverId);
  if (!cover) throw new AppError("INVALID_COVER", 400, "Choose someone from your team.", { coverId: "Not in your team" });
  const handover = { coverId: cover.id, coverName: cover.name, items: input.items };
  const isNew = request.handover?.coverId !== cover.id;
  await LeaveRequest.updateOne({ _id: request._id }, { $set: { handover } });
  if (isNew) {
    await record(user, { requestId: request._id, action: "HANDOVER_SAVED" });
    await covering(cover.id, request, input.items.map((i) => i.text));
  }
  return handover;
}
async function remind(user, id) {
  const request = await getOwn(user, id);
  if (!["PENDING_MANAGER", "PENDING_HOD"].includes(request.status)) {
    throw new AppError("NOT_WAITING", 409, "Nobody needs to decide this request right now.");
  }
  const updated = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, status: request.status, $or: [{ lastReminderAt: null }, { lastReminderAt: { $lte: new Date(Date.now() - REMINDER_GAP_MS) } }] },
    { $set: { lastReminderAt: /* @__PURE__ */ new Date() } },
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw new AppError("REMINDED_RECENTLY", 429, "You already sent a reminder in the last 24 hours. You can send another one tomorrow.");
  await record(user, { requestId: request._id, action: "REMINDER_SENT" });
  await reminder(updated);
  return (await withProgress([updated]))[0];
}

// src/routes/leaves.ts
var leavesRouter = Router();
var canApply = requirePermission("leave.apply");
leavesRouter.post("/", canApply, async (req, res) => {
  const input = createLeaveSchema.parse(req.body);
  res.status(201).json(await submit(req.user, input));
});
leavesRouter.post("/preview", canApply, async (req, res) => {
  res.json(await preview(req.user, previewSchema.parse(req.body)));
});
leavesRouter.get("/mine", async (req, res) => {
  const { status } = listQuerySchema.parse(req.query);
  res.json(await listMine(req.user, status));
});
leavesRouter.get("/cover-options", async (req, res) => {
  res.json(await coverOptions(req.user));
});
leavesRouter.put("/:id/handover", canApply, async (req, res) => {
  res.json(await saveHandover(req.user, String(req.params.id), handoverSchema.parse(req.body)));
});
leavesRouter.get("/:id", async (req, res) => {
  res.json(await getDetail(req.user, req.params.id));
});
leavesRouter.put("/:id", canApply, async (req, res) => {
  res.json(await edit2(req.user, String(req.params.id), createLeaveSchema.parse(req.body)));
});
leavesRouter.post("/:id/cancel", async (req, res) => {
  res.json(await cancel2(req.user, req.params.id));
});
leavesRouter.post("/:id/remind", async (req, res) => {
  res.json(await remind(req.user, req.params.id));
});
leavesRouter.post("/:id/respond", async (req, res) => {
  const input = respondSchema.parse(req.body);
  res.json(await respond2(req.user, req.params.id, input));
});

// src/routes/approvals.ts
import { Router as Router2 } from "express";
var approvalsRouter = Router2();
approvalsRouter.use(requirePermission("approvals.decide"));
approvalsRouter.get("/", async (req, res) => {
  res.json(await queue(req.user, approvalQuerySchema.parse(req.query)));
});
approvalsRouter.post("/bulk-approve", async (req, res) => {
  res.json(await bulkApprove(req.user, bulkSchema.parse(req.body).ids));
});
approvalsRouter.get("/:id", async (req, res) => {
  const detail = await getDetail(req.user, req.params.id);
  res.json({ ...detail, request: await withInsights(detail.request, req.user) });
});
approvalsRouter.post("/:id/actions", async (req, res) => {
  const input = actionSchema.parse(req.body);
  res.json(await act(req.user, req.params.id, input));
});

// src/routes/documents.ts
import { Router as Router3 } from "express";
import multer2 from "multer";
var documentsRouter = Router3();
var uploadOne = multer2({ storage: multer2.memoryStorage(), limits: { fileSize: MAX_BYTES } }).single("file");
documentsRouter.post("/", uploadOne, async (req, res) => {
  res.status(201).json(await upload(req.user, req.file));
});
documentsRouter.post("/:id/verify", requirePermission("approvals.decide"), async (req, res) => {
  res.json(await verify(req.user, String(req.params.id)));
});
documentsRouter.get("/:id", async (req, res) => {
  const doc = await download(req.user, req.params.id);
  res.setHeader("Content-Type", doc.mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(doc.filename)}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(doc.data);
});

// src/routes/meta.ts
import { Router as Router4 } from "express";
import { z as z10 } from "zod";

// src/services/hrService.ts
import { z as z9 } from "zod";

// src/models/MonthClose.ts
import { Schema as Schema13, model as model13 } from "mongoose";
var schema3 = new Schema13({ _id: { type: String, match: /^\d{4}-\d{2}$/ }, byName: { type: String, required: true }, openItems: { type: Number, default: 0 } }, { timestamps: true });
var MonthClose = model13("MonthClose", schema3);

// src/services/hrService.ts
var n2 = (count2, word) => `${count2} ${word}${count2 === 1 ? "" : "s"}`;
async function monthReport(viewer, month) {
  const { from, to } = monthRange(month);
  const people = await User.find({ ...visiblePeople(viewer), role: { $ne: "SYSADMIN" }, $or: [{ active: { $ne: false } }, { updatedAt: { $gte: from } }] }).sort({ name: 1 }).lean();
  const ids = people.map((p) => p.clerkId);
  const year = from.getUTCFullYear();
  const [leaves, adjustments, facts, policy] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: ids }, status: "APPROVED", fromDate: { $lte: to }, toDate: { $gte: from } }).lean(),
    BalanceAdjustment.find({ userId: { $in: ids }, kind: "ENCASHMENT", createdAt: { $gte: from, $lt: addDays(to, 1) } }).lean(),
    loadFacts(ids, year),
    getPolicy()
  ]);
  const rows2 = await Promise.all(people.map(async (p) => {
    const holidays = await holidayMap(from, to, p.location);
    let paid = 0, unpaid = 0;
    for (const l of leaves.filter((x) => x.employeeId === p.clerkId)) {
      const days2 = l.halfDay ? 0.5 : breakdown(l.fromDate < from ? from : l.fromDate, l.toDate > to ? to : l.toDate, holidays).working;
      if (getLeaveType(l.leaveType).unpaid) unpaid += days2;
      else paid += days2;
    }
    const workingDays = breakdown(from, to, holidays).working;
    return {
      id: p.clerkId,
      code: p.employeeCode,
      name: p.name,
      department: p.department,
      location: p.location,
      active: p.active !== false,
      workingDays,
      paid,
      unpaid,
      payable: workingDays - unpaid,
      encashed: -adjustments.filter((a) => a.userId === p.clerkId).reduce((s, a) => s + a.days, 0),
      earnedLeft: balancesFrom(facts.get(p.clerkId), policy, year).find((b) => b.code === "ANNUAL").available
    };
  }));
  return { month, rows: rows2, totals: { paid: rows2.reduce((s, r) => s + r.paid, 0), unpaid: rows2.reduce((s, r) => s + r.unpaid, 0), encashed: rows2.reduce((s, r) => s + r.encashed, 0) } };
}
async function monthReportCsv(viewer, month) {
  const { rows: rows2 } = await monthReport(viewer, month);
  await record(viewer, { action: "REPORT_EXPORTED", meta: { target: `Payroll ${month}` } });
  return csv([
    ["Employee ID", "Name", "Department", "Location", "Month", "Working days", "Paid leave", "Unpaid leave", "Payable days", "Encashed days", "Earned leave left"],
    ...rows2.map((r) => [r.code, r.name, r.department ?? "", r.location ?? "", month, r.workingDays, r.paid, r.unpaid, r.payable, r.encashed, r.earnedLeft ?? ""].map(String))
  ]);
}
async function closing(viewer, month) {
  const { from, to } = monthRange(month);
  const today = orgToday();
  const people = await User.find({ ...visiblePeople(viewer), active: { $ne: false }, role: { $ne: "SYSADMIN" } }).lean();
  const ids = people.map((p) => p.clerkId);
  const nameOf = (id) => people.find((p) => p.clerkId === id)?.name ?? "";
  const year = Math.min(from.getUTCFullYear(), today.getUTCFullYear());
  const [open, unpaid, docs, facts, policy, recentLeave, closed] = await Promise.all([
    LeaveRequest.find({ employeeId: { $in: ids }, status: { $in: OPEN_STATUSES }, fromDate: { $lte: to } }).lean(),
    LeaveRequest.find({ employeeId: { $in: ids }, status: "APPROVED", leaveType: "UNPAID", fromDate: { $lte: to }, toDate: { $gte: from } }).lean(),
    LeaveRequest.find({ employeeId: { $in: ids }, status: "APPROVED", fromDate: { $lte: to }, toDate: { $gte: from }, "documentIds.0": { $exists: true } }).select("employeeId documentIds").lean(),
    loadFacts(ids, year),
    getPolicy(),
    LeaveRequest.distinct("employeeId", { employeeId: { $in: ids }, status: "APPROVED", leaveType: { $in: ["ANNUAL", "CASUAL"] }, toDate: { $gte: addDays(today, -120) } }),
    MonthClose.findById(month).lean()
  ]);
  const unverified = new Set((await LeaveDocument.find({ _id: { $in: docs.flatMap((d) => d.documentIds) }, verifiedAt: null }).select("_id").lean()).map((d) => String(d._id)));
  const late = (await withProgress(open)).filter((r) => r.progress.sla === "LATE");
  const balances = people.map((p) => ({ p, b: balancesFrom(facts.get(p.clerkId), policy, year) }));
  const fmt2 = (r) => +r.fromDate === +r.toDate ? formatDay(r.fromDate) : `${formatDay(r.fromDate)} to ${formatDay(r.toDate)}`;
  const person = (id, note) => ({ personId: id, name: nameOf(id), note });
  const checks = [
    { key: "undecided", title: "Leave in this month still waiting for a decision", why: "Payroll cannot tell yet whether these days are paid.", must: true, items: open.map((r) => person(r.employeeId, fmt2(r))) },
    { key: "negative", title: "Balances below zero", why: "More days were taken than the person has. Add a correction or record the extra days as unpaid.", must: true, items: balances.flatMap(({ p, b }) => b.filter((x) => x.available !== null && x.available < 0).map((x) => person(p.clerkId, `${x.label}: ${x.available}`))) },
    { key: "documents", title: "Documents nobody has checked", why: "The leave was approved, but no approver marked the document as checked.", must: false, items: docs.filter((d) => d.documentIds.some((x) => unverified.has(String(x)))).map((d) => person(d.employeeId, "Document to check")) },
    { key: "unpaid", title: "Unpaid leave to deduct", why: "These days are in the payroll export as unpaid.", must: false, items: unpaid.map((r) => person(r.employeeId, fmt2(r))) },
    { key: "compoff", title: "Comp-off not taken yet", why: "Remind people to use the days they earned.", must: false, items: balances.flatMap(({ p, b }) => b.filter((x) => x.code === "COMPOFF" && x.available > 0).map((x) => person(p.clerkId, n2(x.available, "day")))) },
    { key: "late", title: "Approvers past their deadline", why: "People are waiting longer than the policy allows.", must: false, items: [...new Set(late.map((r) => r.progress.next?.id ?? ""))].filter(Boolean).map((id) => ({ personId: id, name: late.find((r) => r.progress.next?.id === id).progress.next.name, note: n2(late.filter((r) => r.progress.next?.id === id).length, "late request") })) },
    { key: "noteam", title: "People without a manager", why: "They cannot apply for leave until they have one.", must: false, items: people.filter((p) => p.role !== "ADMIN" && !p.managerId).map((p) => person(p.clerkId, "No manager")) },
    { key: "rest", title: "No planned break in four months", why: "Only a nudge to encourage time off. It looks at earned and casual leave, never at sick leave.", must: false, items: people.filter((p) => !recentLeave.includes(p.clerkId) && p.createdAt < addDays(today, -120)).map((p) => person(p.clerkId, "Encourage a break")) }
  ];
  return { month, ended: to < today, checks, closed: closed ? { byName: closed.byName, at: closed.createdAt, openItems: closed.openItems } : null };
}
async function closeMonth(actor, month) {
  const { checks, ended, closed } = await closing(actor, month);
  if (!ended) throw new AppError("MONTH_NOT_OVER", 409, "This month is not over yet.");
  if (closed) throw new AppError("ALREADY_CLOSED", 409, `${closed.byName} already signed off this month.`);
  const blocking = checks.filter((c) => c.must && c.items.length);
  if (blocking.length) throw new AppError("OPEN_ITEMS", 409, `Finish these first: ${blocking.map((b) => b.title.toLowerCase()).join("; ")}.`);
  await MonthClose.create({ _id: month, byName: actor.name, openItems: checks.reduce((s, c) => s + c.items.length, 0) });
  await record(actor, { action: "MONTH_CLOSED", meta: { target: month } });
  return closing(actor, month);
}
var adjustSchema = z9.object({
  userIds: z9.array(z9.string().min(1)).min(1, "Choose at least one person.").max(200),
  leaveType: z9.enum(LEAVE_TYPE_CODES),
  year: z9.coerce.number().int().min(2020).max(2100),
  days: z9.coerce.number().min(-60).max(60).refine((d) => d !== 0 && Number.isInteger(d * 2), "Use whole or half days, not zero."),
  kind: z9.enum(["COMP_OFF", "ENCASHMENT", "CORRECTION"]),
  reason: z9.string().trim().min(3, "Give a reason; people see it in their balance.").max(200)
});
async function adjustBalances(actor, input) {
  if (input.userIds.includes(actor.id)) throw new AppError("FORBIDDEN", 403, "You cannot adjust your own balance.");
  if (input.kind === "ENCASHMENT" && input.days > 0) throw new AppError("VALIDATION", 400, "Encashing takes days away, so use a minus number.", { days: "Must be negative" });
  if (input.kind === "COMP_OFF" && (input.leaveType !== "COMPOFF" || input.days < 0)) throw new AppError("VALIDATION", 400, "Comp-off adds days to the comp-off balance.", { leaveType: "Choose comp-off" });
  if (getLeaveType(input.leaveType).quota === null) throw new AppError("VALIDATION", 400, "This leave type has no balance to adjust.", { leaveType: "No balance" });
  const people = await User.find({ ...visiblePeople(actor), clerkId: { $in: input.userIds } }).select("clerkId name").lean();
  if (people.length !== new Set(input.userIds).size) throw notFound("Person");
  if (input.days < 0) {
    for (const p of people) {
      const left = (await getBalances(p.clerkId, input.year)).find((b) => b.code === input.leaveType).available;
      if (input.kind === "ENCASHMENT" && left + input.days < 0) throw new AppError("INSUFFICIENT_BALANCE", 422, `${p.name} has only ${n2(left, "day")} left to encash.`);
    }
  }
  const { userIds: _ids, ...rest } = input;
  await BalanceAdjustment.insertMany(people.map((p) => ({ ...rest, userId: p.clerkId, byId: actor.id, byName: actor.name })));
  for (const p of people) await record(actor, { action: "BALANCE_ADJUSTED", comment: input.reason, meta: { target: p.name, targetId: p.clerkId, before: {}, after: { leaveType: input.leaveType, days: input.days, kind: input.kind } } });
  return { adjusted: people.length };
}
var importRow = z9.object({ name: z9.string(), email: z9.string(), role: z9.string().optional(), managerEmail: z9.string().optional(), department: z9.string().optional(), jobTitle: z9.string().optional() });
var importSchema = z9.object({ rows: z9.array(importRow).min(1, "The file has no rows.").max(200, "Import at most 200 people at a time."), dryRun: z9.boolean().default(true) });
var ROLE_WORDS = { "": "EMPLOYEE", employee: "EMPLOYEE", manager: "MANAGER", admin: "ADMIN", hod: "ADMIN" };
async function importPeople(actor, input) {
  const results = [];
  const seen = /* @__PURE__ */ new Set();
  for (const [i, raw] of input.rows.entries()) {
    const at = { row: i + 1, name: raw.name || raw.email };
    const managerEmail = raw.managerEmail?.trim().toLowerCase();
    const manager = managerEmail ? await User.findOne({ ...visiblePeople(actor), email: managerEmail }).lean() : null;
    const parsed = inviteSchema2.safeParse({
      name: raw.name,
      email: raw.email,
      jobTitle: raw.jobTitle ?? "",
      role: ROLE_WORDS[(raw.role ?? "").trim().toLowerCase()] ?? raw.role,
      managerId: manager?.clerkId ?? null,
      department: raw.department?.trim() || manager?.department || ""
    });
    try {
      if (managerEmail && !manager) throw new AppError("INVALID_MANAGER", 400, `No one in Vista has the email ${raw.managerEmail}.`);
      if (!parsed.success) throw new AppError("VALIDATION", 400, parsed.error.issues[0].message);
      if (seen.has(parsed.data.email)) throw new AppError("DUPLICATE", 400, "This email appears twice in the file.");
      seen.add(parsed.data.email);
      await createInvite(actor, parsed.data, input.dryRun);
      results.push({ ...at, ok: true, message: input.dryRun ? "Ready to add" : "Added" });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ ...at, ok: false, message: err.message });
    }
  }
  return { results, ok: results.filter((r) => r.ok).length };
}
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function describePolicy(p) {
  const label2 = (c) => getLeaveType(c).label.toLowerCase();
  const carried = Object.entries(p.carryForward).filter(([, d]) => d > 0);
  return [
    `Leave of up to ${n2(p.longLeaveThresholdDays, "consecutive day")} needs one approval. Anything longer needs the manager, then the HOD, and a document. Weekends and holidays inside the dates count.`,
    `Approvers have ${n2(p.approvalSlaDays, "working day")} to decide. After that the request is escalated to the HOD, who may decide instead.`,
    "Planned leave that nobody decides before it starts expires, and the days go back to the balance.",
    p.cancelNoticeDays ? `Approved leave can be taken back until ${n2(p.cancelNoticeDays, "day")} before it starts.` : "Approved leave can be taken back until the day it starts.",
    p.monthlyAccrual.length ? `Earned a little each month: ${p.monthlyAccrual.map(label2).join(", ")}. Everything else is available from 1 January.` : "The full yearly quota is available from 1 January. People who join mid-year get the months that are left.",
    carried.length ? `Unused days move into the next year: ${carried.map(([c, d]) => `up to ${n2(d, "day")} of ${label2(c)}`).join(", ")}. They lapse at the end of ${MONTHS[p.carryExpiryMonth - 1]}.` : "Unused days do not move into the next year.",
    p.autoApproveMaxDays ? `Earned and casual leave of up to ${n2(p.autoApproveMaxDays, "day")} is approved automatically when nobody else in the team is off. Sick, wellness, parental and bereavement leave always goes to a person.` : "Every request is decided by a person."
  ];
}
async function simulatePolicy(viewer, change) {
  const before = await getPolicy();
  const after = { ...before, ...change, quotas: { ...before.quotas, ...change.quotas }, carryForward: { ...before.carryForward, ...change.carryForward } };
  const people = await User.find({ ...visiblePeople(viewer), active: { $ne: false }, role: { $ne: "SYSADMIN" } }).select("clerkId name").sort({ name: 1 }).lean();
  const year = orgToday().getUTCFullYear();
  const facts = await loadFacts(people.map((p) => p.clerkId), year);
  const types = LEAVE_TYPES.map((t) => {
    const rows2 = people.map((p) => {
      const get = (policy) => balancesFrom(facts.get(p.clerkId), policy, year).find((b) => b.code === t.code).available;
      return { id: p.clerkId, name: p.name, before: get(before), after: get(after) };
    }).filter((r) => r.before !== r.after);
    return { code: t.code, label: t.label, changed: rows2.length, belowZero: rows2.filter((r) => (r.after ?? 0) < 0 && (r.before ?? 0) >= 0) };
  }).filter((t) => t.changed);
  const recent = await LeaveRequest.find({ employeeId: { $in: people.map((p) => p.clerkId) }, createdAt: { $gte: addDays(orgToday(), -90) }, $expr: { $ne: ["$managerId", "$hodId"] } }).select("calendarDays").lean();
  const twoStep = (p) => recent.filter((r) => isLongLeave(r.calendarDays, p.longLeaveThresholdDays)).length;
  return { types, route: { requests: recent.length, before: twoStep(before), after: twoStep(after) }, words: describePolicy(after) };
}
async function profile(viewer, id) {
  const p = await User.findOne({ clerkId: id }).lean();
  if (!p) throw notFound("Person");
  const approver = [p.managerId, p.hodId].includes(viewer.id);
  const hr = can(viewer.role, "people.manage") && !!await User.exists({ $and: [{ clerkId: id }, visiblePeople(viewer)] });
  const colleague = !!viewer.managerId && (p.managerId === viewer.managerId || [viewer.managerId, viewer.hodId].includes(id));
  if (id !== viewer.id && !approver && !hr && !colleague) throw notFound("Person");
  const full = id === viewer.id || approver || hr;
  const today = orgToday();
  const [leads, reports, upcoming, history, balances] = await Promise.all([
    User.find({ clerkId: { $in: [p.managerId, p.hodId].filter((x) => !!x) } }).select("clerkId name role").lean(),
    User.find({ managerId: id, active: { $ne: false } }).select("clerkId name").sort({ name: 1 }).lean(),
    LeaveRequest.find({ employeeId: id, status: "APPROVED", toDate: { $gte: today } }).select("fromDate toDate").sort({ fromDate: 1 }).limit(3).lean(),
    full ? LeaveRequest.find({ employeeId: id }).select("leaveType fromDate toDate workingDays status managerId hodId employeeId").sort({ fromDate: -1 }).limit(8).lean() : [],
    full ? getBalances(id) : []
  ]);
  const lead = (x) => {
    const u = leads.find((l) => l.clerkId === x);
    return u ? { id: u.clerkId, name: u.name, role: u.role } : null;
  };
  return {
    id: p.clerkId,
    name: p.name,
    role: p.role,
    jobTitle: p.jobTitle,
    department: p.department,
    location: p.location,
    employeeCode: p.employeeCode,
    active: p.active !== false,
    email: p.email,
    phone: full ? p.phone : "",
    joinedOn: full ? p.joinedOn ?? null : null,
    manager: lead(p.managerId),
    hod: p.hodId !== p.managerId ? lead(p.hodId) : null,
    reports: reports.map((r) => ({ id: r.clerkId, name: r.name })),
    offNow: upcoming.some((l) => l.fromDate <= today),
    upcoming: upcoming.map((l) => ({ from: formatDay(l.fromDate), to: formatDay(l.toDate) })),
    full,
    canAdjust: hr && id !== viewer.id,
    // Sensitive types are named only to the people who decide on them.
    history: history.map((h) => {
      const involved = [h.employeeId, h.managerId, h.hodId].includes(viewer.id);
      return { _id: String(h._id), label: involved || !getLeaveType(h.leaveType).protected ? getLeaveType(h.leaveType).label : "Leave", from: formatDay(h.fromDate), to: formatDay(h.toDate), workingDays: h.workingDays, status: h.status, canOpen: involved };
    }),
    balances: balances.filter((b) => b.quota !== null && (b.total || b.used) && (viewer.id === id || approver || !getLeaveType(b.code).protected))
  };
}

// src/services/upcomingHolidays.ts
async function upcomingHolidays(user, today, limit = 4) {
  const map = await holidayMap(today, addDays(today, 180), user.location);
  const start = today.toISOString().slice(0, 10);
  return [...map].filter(([date]) => date >= start).sort().slice(0, limit).map(([date, name]) => ({ date, name }));
}

// src/routes/meta.ts
var metaRouter = Router4();
var yearSchema = z10.coerce.number().int().min(2020).max(2100);
metaRouter.get("/me", async (req, res) => {
  const user = req.user;
  const demo = isDemoAddress(user.email);
  const [balances, holidays] = await Promise.all([getBalances(user.id), upcomingHolidays(user, orgToday())]);
  res.json({ ...user, balances, holidays, year: orgToday().getUTCFullYear(), permissions: permissionsOf(user.role), demo, readOnly: demo && !demoWritesAllowed() });
});
metaRouter.get("/balances", async (req, res) => {
  res.json(await getBalances(req.user.id, yearSchema.parse(req.query.year)));
});
metaRouter.get("/balances/:code/ledger", async (req, res) => {
  const code = z10.enum(LEAVE_TYPE_CODES).parse(req.params.code);
  const year = req.query.year ? yearSchema.parse(req.query.year) : orgToday().getUTCFullYear();
  const who = String(req.query.person ?? req.user.id);
  if (who !== req.user.id && !(await profile(req.user, who)).balances.some((b) => b.code === code)) throw notFound("Balance");
  res.json(await ledger(who, code, year));
});
metaRouter.get("/people/:id/profile", async (req, res) => {
  res.json(await profile(req.user, String(req.params.id)));
});
metaRouter.get("/calendar", async (req, res) => {
  res.json(await calendar(req.user, calendarQuerySchema.parse(req.query)));
});
metaRouter.get("/planner", requirePermission("leave.apply"), async (req, res) => {
  res.json(await planner(req.user));
});
var canDecide = requirePermission("approvals.decide");
metaRouter.get("/me/delegation", canDecide, async (req, res) => {
  res.json(await getDelegation(req.user));
});
metaRouter.put("/me/delegation", canDecide, async (req, res) => {
  res.json(await setDelegation(req.user, delegationSchema.parse(req.body)));
});
metaRouter.delete("/me/delegation", canDecide, async (req, res) => {
  res.json(await endDelegation(req.user));
});
metaRouter.get("/leave-types", async (_req, res) => {
  const policy = await getPolicy();
  res.json({
    types: LEAVE_TYPES.map((t) => ({ ...t, quota: policy.quotas[t.code] ?? t.quota })),
    longLeaveThresholdDays: policy.longLeaveThresholdDays,
    cancelNoticeDays: policy.cancelNoticeDays,
    approvalSlaDays: policy.approvalSlaDays,
    timeZone: ORG_TIME_ZONE,
    policyInWords: describePolicy(policy)
  });
});
metaRouter.get("/holidays", async (req, res) => {
  const year = req.query.year ? yearSchema.parse(req.query.year) : orgToday().getUTCFullYear();
  const rows2 = await holidaysOf(year);
  res.json(req.query.mine ? rows2.filter((h) => !h.location || h.location === req.user.location) : rows2);
});
metaRouter.get("/permissions", requirePermission("people.manage"), (_req, res) => {
  res.json(Object.entries(PERMISSIONS).map(([key, p]) => ({ key, ...p })));
});
metaRouter.get("/audit", requirePermission("audit.view"), async (req, res) => {
  res.json(await search(req.user, auditQuerySchema.parse(req.query)));
});
metaRouter.get("/audit/export", requirePermission("audit.view"), async (req, res) => {
  const csv2 = await exportCsv(req.user, auditQuerySchema.parse(req.query));
  res.setHeader("Content-Disposition", 'attachment; filename="vista-audit-log.csv"');
  res.type("text/csv").send(isDemoAddress(req.user.email) ? hideRealEmails(csv2) : csv2);
});

// src/routes/team.ts
import { Router as Router5 } from "express";
import { z as z11 } from "zod";

// src/models/TeamRequest.ts
import { Schema as Schema14, model as model14 } from "mongoose";
var teamRequestSchema = new Schema14(
  {
    employeeId: { type: String, required: true },
    employeeName: { type: String, required: true },
    employeeEmail: { type: String, required: true },
    managerId: { type: String, required: true },
    message: { type: String, default: "" },
    status: { type: String, enum: ["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN"], default: "PENDING" },
    decisionComment: { type: String, default: "" }
  },
  { timestamps: true }
);
teamRequestSchema.index({ managerId: 1, status: 1 });
teamRequestSchema.index({ employeeId: 1 }, { name: "one_pending_per_employee", unique: true, partialFilterExpression: { status: "PENDING" } });
var TeamRequest = model14("TeamRequest", teamRequestSchema);

// src/services/teamService.ts
async function searchManagers(query = "") {
  const q = query.trim();
  const filter = { role: "MANAGER", active: { $ne: false } };
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: rx }, { email: rx }, { employeeCode: rx }];
  }
  const managers = await User.find(filter).sort({ name: 1 }).limit(20).lean();
  return managers.map((m) => ({ id: m.clerkId, name: m.name, email: m.email, employeeCode: m.employeeCode, department: m.department }));
}
async function myRequest(user) {
  return TeamRequest.findOne({ employeeId: user.id }).sort({ createdAt: -1 }).lean();
}
async function requestToJoin(user, managerId, message) {
  if (user.managerId) throw new AppError("ALREADY_IN_TEAM", 409, "You are already part of a team.");
  if (user.role !== "EMPLOYEE") throw new AppError("FORBIDDEN", 403, "Only employees join a team this way.");
  const manager = await User.findOne({ clerkId: managerId, role: "MANAGER", active: { $ne: false } }).lean();
  if (!manager) throw new AppError("MANAGER_NOT_FOUND", 404, "We could not find that manager. Check the name or ID and try again.");
  await TeamRequest.updateMany({ employeeId: user.id, status: "PENDING" }, { $set: { status: "WITHDRAWN" } });
  const request = await TeamRequest.create({
    employeeId: user.id,
    employeeName: user.name,
    employeeEmail: user.email,
    managerId,
    message: message.trim()
  });
  await record(user, { action: "TEAM_JOIN_REQUESTED", comment: message, meta: { managerId, managerName: manager.name } });
  await joinRequested(managerId, user.name, user.email, message);
  return request.toObject();
}
async function inbox(manager) {
  return TeamRequest.find({ managerId: manager.id, status: "PENDING" }).sort({ createdAt: 1 }).lean();
}
async function decide2(manager, id, decision, comment) {
  const request = await TeamRequest.findById(id).lean().catch(() => null);
  if (!request || request.managerId !== manager.id) throw notFound("Team request");
  const status = decision === "ACCEPT" ? "ACCEPTED" : "REJECTED";
  const updated = await TeamRequest.findOneAndUpdate(
    { _id: id, status: "PENDING" },
    { $set: { status, decisionComment: comment } },
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw new AppError("ALREADY_DECIDED", 409, "This request was already handled.");
  if (decision === "ACCEPT") {
    await User.updateOne(
      { clerkId: request.employeeId },
      { $set: { managerId: manager.id, hodId: manager.hodId ?? manager.id, department: manager.department } }
    );
    forgetUser(request.employeeId);
  }
  await record(manager, {
    action: decision === "ACCEPT" ? "TEAM_JOIN_ACCEPTED" : "TEAM_JOIN_REJECTED",
    comment,
    meta: { employeeId: request.employeeId, employeeName: request.employeeName }
  });
  await joinDecided(request.employeeId, manager.name, decision === "ACCEPT", comment);
  return updated;
}
async function myTeam(manager) {
  const members = await User.find({ managerId: manager.id, active: { $ne: false } }).sort({ name: 1 }).lean();
  return members.map(toCurrentUser);
}
async function allUsers(viewer) {
  const users = await User.find({ ...visiblePeople(viewer), active: { $ne: false } }).sort({ role: 1, name: 1 }).lean();
  return users.map(toCurrentUser);
}

// src/routes/team.ts
var teamRouter = Router5();
teamRouter.get("/managers", async (req, res) => {
  res.json(await searchManagers(String(req.query.q ?? "")));
});
teamRouter.get("/join-request", async (req, res) => {
  res.json(await myRequest(req.user));
});
var joinSchema = z11.object({
  managerId: z11.string({ error: "Choose your manager." }).min(1, "Choose your manager."),
  message: z11.string().trim().max(300, "Keep the note under 300 characters.").optional().default("")
});
teamRouter.post("/join-request", async (req, res) => {
  const input = joinSchema.parse(req.body);
  res.status(201).json(await requestToJoin(req.user, input.managerId, input.message));
});
teamRouter.get("/requests", requirePermission("team.manage"), async (req, res) => {
  res.json(await inbox(req.user));
});
var decisionSchema = z11.object({
  decision: z11.enum(["ACCEPT", "REJECT"], { error: "Choose accept or reject." }),
  comment: z11.string().trim().max(300).optional().default("")
});
teamRouter.post("/requests/:id/decision", requirePermission("team.manage"), async (req, res) => {
  const input = decisionSchema.parse(req.body);
  res.json(await decide2(req.user, String(req.params.id), input.decision, input.comment));
});
teamRouter.get("/members", requirePermission("dashboard.view"), async (req, res) => {
  res.json(req.user.role !== "MANAGER" ? await allUsers(req.user) : await myTeam(req.user));
});

// src/routes/admin.ts
import { Router as Router6 } from "express";

// src/middleware/demo.ts
function blockDemoWrites(req, _res, next) {
  if (isDemoAddress(req.user?.email) && !demoWritesAllowed()) {
    throw new AppError("DEMO_READ_ONLY", 403, "This is the public demo, so company settings are read-only. Leave requests and approvals work as normal and reset every night.");
  }
  next();
}
function hideEmailsFromDemo(req, res, next) {
  if (isDemoAddress(req.user?.email)) {
    res.json = (body) => res.type("application/json").send(hideRealEmails(JSON.stringify(body ?? null)));
  }
  next();
}

// src/services/statsService.ts
import { z as z12 } from "zod";
var scopeOf = (user) => user.role === "MANAGER" ? { managerId: user.id } : {};
var peopleIn = async (user) => (await User.find({ active: { $ne: false }, ...user.role === "MANAGER" ? { managerId: user.id } : { role: { $in: ["EMPLOYEE", "MANAGER", "ADMIN"] }, ...visiblePeople(user) } }).select("clerkId").lean()).map((p) => p.clerkId);
var shownType = (user, r) => [r.managerId, r.hodId].includes(user.id) || !getLeaveType(r.leaveType).protected ? r.leaveType : null;
var listQuery = z12.object({
  status: z12.string().max(100).optional().default(""),
  type: z12.string().max(20).optional().default(""),
  from: z12.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z12.literal("")),
  to: z12.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z12.literal("")),
  page: z12.coerce.number().int().min(1).catch(1)
});
async function requestsBehind(user, query) {
  const pageSize = 25;
  const filter = { ...scopeOf(user), employeeId: { $in: await peopleIn(user) } };
  if (query.status) filter.status = { $in: query.status === "OPEN" ? OPEN_STATUSES : query.status.split(",") };
  if (query.type) filter.leaveType = query.type;
  if (query.from || query.to) filter.fromDate = { ...query.from ? { $gte: parseDay(query.from) } : {}, ...query.to ? { $lte: parseDay(query.to) } : {} };
  const sensitive = LEAVE_TYPES.find((t) => t.code === query.type)?.protected;
  const shown = sensitive ? { $and: [filter, { $or: [{ managerId: user.id }, { hodId: user.id }] }] } : filter;
  const [rows2, total, all] = await Promise.all([
    LeaveRequest.find(shown).sort({ fromDate: -1, _id: -1 }).skip((query.page - 1) * pageSize).limit(pageSize).lean(),
    LeaveRequest.countDocuments(shown),
    LeaveRequest.countDocuments(filter)
  ]);
  return {
    total,
    hidden: all - total,
    page: query.page,
    pageSize,
    items: rows2.map((r) => ({
      _id: String(r._id),
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      department: r.department,
      leaveType: shownType(user, r),
      fromDate: r.fromDate,
      toDate: r.toDate,
      workingDays: r.workingDays,
      status: r.status,
      canOpen: [r.managerId, r.hodId].includes(user.id)
    }))
  };
}
async function dashboard(user) {
  const scope = scopeOf(user);
  const people = await User.find({ active: { $ne: false }, ...user.role === "MANAGER" ? { managerId: user.id } : { role: { $in: ["EMPLOYEE", "MANAGER", "ADMIN"] }, ...visiblePeople(user) } }).select("clerkId name email role department").sort({ name: 1 }).lean();
  const ids = people.map((p) => p.clerkId);
  const today = orgToday();
  const in7 = addDays(today, 7);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const yearStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  const base = { ...scope, employeeId: { $in: ids } };
  const [pending, approvedThisMonth, byType, byStatus, current, upcoming] = await Promise.all([
    LeaveRequest.countDocuments({ ...base, status: { $in: ["PENDING_MANAGER", "PENDING_HOD", "INFO_REQUESTED"] } }),
    LeaveRequest.countDocuments({ ...base, status: "APPROVED", fromDate: { $gte: monthStart, $lt: nextMonth } }),
    LeaveRequest.aggregate([
      { $match: { ...base, status: "APPROVED", fromDate: { $gte: yearStart } } },
      { $group: { _id: "$leaveType", days: { $sum: "$workingDays" }, requests: { $sum: 1 } } }
    ]),
    LeaveRequest.aggregate([{ $match: { ...base, fromDate: { $gte: yearStart } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    LeaveRequest.find({ ...base, status: "APPROVED", fromDate: { $lte: today }, toDate: { $gte: today } }).select("employeeId leaveType toDate managerId hodId").lean(),
    LeaveRequest.find({ ...base, status: { $in: ["APPROVED", "PENDING_MANAGER", "PENDING_HOD"] }, fromDate: { $gt: today, $lte: in7 } }).select("employeeId employeeName leaveType fromDate toDate status managerId hodId").sort({ fromDate: 1 }).lean()
  ]);
  const onLeave = new Map(current.map((r) => [r.employeeId, r]));
  const roster = people.map((p) => {
    const away = onLeave.get(p.clerkId);
    return {
      id: p.clerkId,
      name: p.name,
      email: p.email,
      role: p.role,
      department: p.department,
      status: away ? "ON_LEAVE" : "WORKING",
      leaveType: away ? shownType(user, away) : null,
      backOn: away ? addDays(new Date(away.toDate), 1).toISOString().slice(0, 10) : null
    };
  });
  const approvers = user.role === "MANAGER" ? [] : await approverActivity(yearStart, user);
  return {
    approvers,
    scope: user.role === "MANAGER" ? "team" : "organisation",
    headcount: people.length,
    onLeaveToday: onLeave.size,
    pending,
    approvedThisMonth,
    yearStart: formatDay(yearStart),
    today: formatDay(today),
    monthStart: formatDay(monthStart),
    monthEnd: formatDay(addDays(nextMonth, -1)),
    holidays: await upcomingHolidays(user, today),
    byType: LEAVE_TYPES.map((t) => {
      const row = byType.find((b) => b._id === t.code);
      return { code: t.code, label: t.label, days: row?.days ?? 0, requests: row?.requests ?? 0 };
    }),
    byStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
    roster,
    upcoming: upcoming.map((u) => ({ _id: String(u._id), employeeId: u.employeeId, employeeName: u.employeeName, fromDate: u.fromDate, toDate: u.toDate, status: u.status, leaveType: shownType(user, u), canOpen: [u.managerId, u.hodId].includes(user.id) }))
  };
}
var DECISIONS = { APPROVED_BY_MANAGER: "approved", APPROVED: "approved", REJECTED: "rejected", INFO_REQUESTED: "askedInfo" };
var WORKFLOW_EVENTS = [...Object.keys(DECISIONS), "SUBMITTED", "EDITED", "INFO_PROVIDED"];
async function approverActivity(since2, viewer) {
  const logs = await AuditLog.find({ requestId: { $ne: null }, action: { $in: WORKFLOW_EVENTS }, at: { $gte: since2 } }).select("requestId actorId actorName actorRole action at").sort({ requestId: 1, at: 1 }).lean();
  const stats = /* @__PURE__ */ new Map();
  let lastRequest = "";
  let lastAt = 0;
  for (const log of logs) {
    const rid = String(log.requestId);
    if (rid !== lastRequest) {
      lastRequest = rid;
      lastAt = 0;
    }
    const kind = DECISIONS[log.action];
    const at = new Date(log.at).getTime();
    if (kind) {
      const row = stats.get(log.actorId) ?? { id: log.actorId, name: log.actorName, role: log.actorRole, approved: 0, rejected: 0, askedInfo: 0, totalMs: 0, decisions: 0 };
      row[kind] += 1;
      if (lastAt) {
        row.totalMs += at - lastAt;
        row.decisions += 1;
      }
      stats.set(log.actorId, row);
    }
    lastAt = at;
  }
  const emails = new Map((await User.find({ ...visiblePeople(viewer), clerkId: { $in: [...stats.keys()] } }).select("clerkId email role").lean()).map((u) => [u.clerkId, u]));
  return [...stats.values()].filter((r) => emails.has(r.id) || !isDemoAddress(viewer.email)).map((r) => {
    const total = r.approved + r.rejected;
    return {
      id: r.id,
      name: r.name,
      role: emails.get(r.id)?.role ?? r.role,
      email: emails.get(r.id)?.email ?? "",
      approved: r.approved,
      rejected: r.rejected,
      askedInfo: r.askedInfo,
      approvalRate: total ? Math.round(r.approved / total * 100) : null,
      avgResponseHours: r.decisions ? Math.round(r.totalMs / r.decisions / 36e5 * 10) / 10 : null
    };
  }).sort((a, b) => b.approved + b.rejected + b.askedInfo - (a.approved + a.rejected + a.askedInfo));
}

// src/services/orgService.ts
import { z as z13 } from "zod";
var orgChangeSchema = z13.object({
  role: z13.enum(["EMPLOYEE", "MANAGER", "ADMIN"], { error: "Choose employee, manager or admin." }).optional(),
  managerId: z13.string().min(1).nullable().optional(),
  department: z13.string().trim().min(1).max(60).optional(),
  joinedOn: z13.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").nullable().optional(),
  active: z13.boolean().optional()
});
async function changeOrg(actor, targetId, input) {
  const target = await User.findOne({ clerkId: targetId }).lean();
  if (!target) throw notFound("Person");
  if (target.role === "SYSADMIN") throw new AppError("FORBIDDEN", 403, "The system admin account cannot be changed here.");
  if (targetId === actor.id) throw new AppError("FORBIDDEN", 403, "You cannot change your own role or account.");
  const touchesAdmin = target.role === "ADMIN" || input.role === "ADMIN";
  if (touchesAdmin && !can(actor.role, "people.grantAdmin")) throw new AppError("FORBIDDEN", 403, "Only the system admin can change admins.");
  if (input.active !== void 0 && input.active !== (target.active !== false)) return setActive(actor, target, input.active);
  const role = input.role ?? target.role;
  let managerId = input.managerId === void 0 ? target.managerId : input.managerId;
  if (role === "ADMIN") managerId = null;
  const reports = await User.countDocuments({ managerId: targetId });
  if (role === "EMPLOYEE" && reports > 0) {
    throw new AppError("HAS_REPORTS", 409, `${target.name} still has ${reports} people reporting to them. Move them to another manager first.`);
  }
  if (target.role === "ADMIN" && role !== "ADMIN") await assertNotSomeonesHod(target);
  let hodId = null;
  if (managerId) {
    if (managerId === targetId) throw new AppError("SELF_MANAGER", 400, "Someone cannot report to themselves.");
    const manager = await User.findOne({ clerkId: managerId }).lean();
    if (!manager || manager.active === false || !["MANAGER", "ADMIN"].includes(manager.role)) {
      throw new AppError("INVALID_MANAGER", 400, "Pick a manager or admin as the reporting manager.");
    }
    if (role === "MANAGER" && manager.role !== "ADMIN") {
      throw new AppError("INVALID_MANAGER", 400, "Managers report to an admin (HOD).");
    }
    let cursor = manager.managerId;
    for (let depth = 0; cursor && depth < 20; depth++) {
      if (cursor === targetId) throw new AppError("CYCLE", 400, "That would create a reporting loop.");
      cursor = (await User.findOne({ clerkId: cursor }).select("managerId").lean())?.managerId;
    }
    hodId = manager.role === "ADMIN" ? manager.clerkId : manager.hodId ?? manager.managerId ?? manager.clerkId;
  }
  const department = input.department ?? target.department;
  const joinedOn = input.joinedOn === void 0 ? target.joinedOn ?? null : input.joinedOn;
  await User.updateOne({ clerkId: targetId }, { $set: { role, managerId, hodId, department, joinedOn } });
  forgetUser(targetId);
  if (managerId !== target.managerId) {
    await LeaveRequest.updateMany(
      { employeeId: targetId, status: { $in: ["PENDING_MANAGER", "INFO_REQUESTED"] }, stage: "MANAGER" },
      { $set: { managerId: managerId ?? hodId ?? targetId, hodId: hodId ?? managerId ?? targetId }, $inc: { version: 1 } }
    );
  }
  if (role === "MANAGER") {
    const reportIds = (await User.find({ managerId: targetId }).select("clerkId").lean()).map((u) => u.clerkId);
    await User.updateMany({ managerId: targetId }, { $set: { hodId: hodId ?? targetId } });
    reportIds.forEach(forgetUser);
  }
  await record(actor, {
    action: role !== target.role ? "ROLE_CHANGED" : "ORG_CHANGED",
    meta: { targetId, target: target.name, before: { role: target.role, managerId: target.managerId, department: target.department, joinedOn: target.joinedOn ?? null }, after: { role, managerId, department, joinedOn } }
  });
  return User.findOne({ clerkId: targetId }).lean();
}
async function assertNotSomeonesHod(target) {
  const n3 = await User.countDocuments({ hodId: target.clerkId, active: { $ne: false } });
  const waiting = await LeaveRequest.countDocuments({ hodId: target.clerkId, status: { $in: OPEN_STATUSES } });
  if (n3 || waiting) throw new AppError("STILL_APPROVER", 409, `${target.name} is still the second-level approver for others. Move those teams to another admin first.`);
}
async function setActive(actor, target, active) {
  if (!active) {
    const reports = await User.countDocuments({ managerId: target.clerkId, active: { $ne: false } });
    if (reports) throw new AppError("HAS_REPORTS", 409, `${target.name} still has ${reports} ${reports === 1 ? "person" : "people"} reporting to them. Move them to another manager first.`);
    if (target.role === "ADMIN") await assertNotSomeonesHod(target);
    const undecided = await LeaveRequest.countDocuments({ managerId: target.clerkId, status: { $in: OPEN_STATUSES } });
    if (undecided) throw new AppError("STILL_APPROVER", 409, `${target.name} still has ${undecided} leave ${undecided === 1 ? "request" : "requests"} to decide.`);
  }
  await User.updateOne({ clerkId: target.clerkId }, { $set: { active } });
  forgetUser(target.clerkId);
  if (!active) {
    const open = await LeaveRequest.find({ employeeId: target.clerkId, status: { $in: OPEN_STATUSES } }).lean();
    for (const r of open) {
      await applyTransition(r, { status: "CANCELLED", stage: r.stage });
      await record(actor, { requestId: r._id, action: "CANCELLED", fromStatus: r.status, toStatus: "CANCELLED", comment: "Account deactivated" });
    }
  }
  await record(actor, { action: active ? "PERSON_REACTIVATED" : "PERSON_DEACTIVATED", meta: { targetId: target.clerkId, target: target.name, before: { active: !active }, after: { active } } });
  return User.findOne({ clerkId: target.clerkId }).lean();
}

// src/routes/admin.ts
var adminRouter = Router6();
adminRouter.get("/stats", requirePermission("dashboard.view"), async (req, res) => {
  res.json(await dashboard(req.user));
});
adminRouter.get("/settings", async (_req, res) => {
  res.json(await getPolicy());
});
adminRouter.put("/settings", requirePermission("policy.manage"), blockDemoWrites, async (req, res) => {
  res.json(await updatePolicy(req.user, settingsSchema2.parse(req.body)));
});
adminRouter.post("/settings/simulate", requirePermission("policy.manage"), async (req, res) => {
  res.json(await simulatePolicy(req.user, settingsSchema2.partial().parse(req.body)));
});
var managePeople = requirePermission("people.manage");
adminRouter.get("/people", managePeople, async (req, res) => {
  res.json(await listPeople(req.user, peopleQuerySchema.parse(req.query)));
});
adminRouter.patch("/org/:id", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await changeOrg(req.user, String(req.params.id), orgChangeSchema.parse(req.body)));
});
adminRouter.get("/org/invites", managePeople, async (req, res) => {
  res.json(await listOpenInvites(req.user));
});
adminRouter.post("/org/invites", managePeople, blockDemoWrites, async (req, res) => {
  res.status(201).json(await createInvite(req.user, inviteSchema2.parse(req.body)));
});
adminRouter.delete("/org/invites/:id", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await cancelInvite(req.user, String(req.params.id)));
});
adminRouter.get("/departments", managePeople, async (req, res) => {
  res.json(await listDepartments(req.user));
});
adminRouter.post("/departments", managePeople, blockDemoWrites, async (req, res) => {
  res.status(201).json(await addDepartment(req.user, departmentSchema2.parse(req.body).name));
});
adminRouter.patch("/departments/:name", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await renameDepartment(req.user, String(req.params.name), departmentSchema2.parse(req.body).name));
});
adminRouter.put("/departments/:name/staffing", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await setStaffing(req.user, String(req.params.name), staffingSchema.parse(req.body).minPresent));
});
adminRouter.delete("/departments/:name", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await removeDepartment(req.user, String(req.params.name)));
});
var manageHolidays = requirePermission("holidays.manage");
adminRouter.post("/holidays", manageHolidays, blockDemoWrites, async (req, res) => {
  res.status(201).json(await addHoliday(req.user, holidaySchema2.parse(req.body)));
});
adminRouter.put("/holidays/:id", manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await editHoliday(req.user, String(req.params.id), holidaySchema2.parse(req.body)));
});
adminRouter.delete("/holidays/:id", manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await removeHoliday(req.user, String(req.params.id)));
});
adminRouter.get("/blackouts", async (_req, res) => {
  res.json(await listBlackouts());
});
adminRouter.post("/blackouts", manageHolidays, blockDemoWrites, async (req, res) => {
  res.status(201).json(await addBlackout(req.user, blackoutSchema.parse(req.body)));
});
adminRouter.delete("/blackouts/:id", manageHolidays, blockDemoWrites, async (req, res) => {
  res.json(await removeBlackout(req.user, String(req.params.id)));
});
adminRouter.post("/balances/adjust", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await adjustBalances(req.user, adjustSchema.parse(req.body)));
});
adminRouter.post("/org/import/check", managePeople, async (req, res) => {
  res.json(await importPeople(req.user, { ...importSchema.parse(req.body), dryRun: true }));
});
adminRouter.post("/org/import", managePeople, blockDemoWrites, async (req, res) => {
  res.json(await importPeople(req.user, { ...importSchema.parse(req.body), dryRun: false }));
});
var seeReports = requirePermission("reports.view");
adminRouter.get("/reports/month", seeReports, async (req, res) => {
  res.json(await monthReport(req.user, monthSchema.parse(req.query.month)));
});
adminRouter.get("/reports/month/export", seeReports, async (req, res) => {
  const month = monthSchema.parse(req.query.month);
  const file = await monthReportCsv(req.user, month);
  res.setHeader("Content-Disposition", `attachment; filename="vista-payroll-${month}.csv"`);
  res.type("text/csv").send(isDemoAddress(req.user.email) ? hideRealEmails(file) : file);
});
adminRouter.get("/closing", seeReports, async (req, res) => {
  res.json(await closing(req.user, monthSchema.parse(req.query.month)));
});
adminRouter.post("/closing", seeReports, blockDemoWrites, async (req, res) => {
  res.json(await closeMonth(req.user, monthSchema.parse(req.body?.month)));
});
adminRouter.get("/stats/requests", requirePermission("dashboard.view"), async (req, res) => {
  res.json(await requestsBehind(req.user, listQuery.parse(req.query)));
});

// src/routes/profile.ts
import { Router as Router7 } from "express";
import { z as z14 } from "zod";
var profileRouter = Router7();
var profileSchema = z14.object({
  name: z14.string().trim().min(2, "Please enter your full name.").max(60),
  jobTitle: z14.string().trim().min(2, "Please enter your job title.").max(60),
  // Accept the ways people actually type numbers ("+91 98765 43210", "98765-43210"), store digits only.
  phone: z14.string().transform((v) => v.replace(/[\s-]/g, "")).pipe(z14.string().regex(/^((\+91)?[6-9]\d{9})?$/, "Enter a valid Indian mobile number, e.g. +91 98765 43210.")).default(""),
  location: z14.string().trim().min(2, "Please choose your work location.").max(60)
});
profileRouter.patch("/me", blockDemoWrites, async (req, res) => {
  const input = profileSchema.parse(req.body);
  const updated = await User.findOneAndUpdate({ clerkId: req.user.id }, { $set: input }, { returnDocument: "after" }).lean();
  forgetUser(req.user.id);
  await record(req.user, { action: "PROFILE_UPDATED", meta: { fields: Object.keys(input) } });
  res.json(updated ? toCurrentUser(updated) : null);
});

// src/routes/notifications.ts
import { Router as Router8 } from "express";

// src/services/notificationService.ts
import { z as z15 } from "zod";
async function inbox2(user) {
  const [items, unread] = await Promise.all([
    Notification.find({ userId: user.id }).select("-email.content").sort({ createdAt: -1 }).limit(50).lean(),
    Notification.countDocuments({ userId: user.id, readAt: null })
  ]);
  return { items, unread };
}
async function markRead(user, ids) {
  await Notification.updateMany({ userId: user.id, readAt: null, ...ids ? { _id: { $in: ids } } : {} }, { $set: { readAt: /* @__PURE__ */ new Date() } });
  return { unread: await Notification.countDocuments({ userId: user.id, readAt: null }) };
}
async function emailPreview(user, id) {
  const n3 = await Notification.findOne({ _id: id, userId: user.id }).lean().catch(() => null);
  if (!n3?.email?.content) throw notFound("Email preview");
  return { subject: n3.email.subject, html: renderEmail(n3.email.content) };
}
var groups = Object.keys(EMAIL_GROUPS);
var prefsSchema = z15.partialRecord(z15.enum(groups), z15.boolean());
var readSchema = z15.object({ ids: z15.array(z15.string().regex(/^[a-f0-9]{24}$/)).max(100).optional() });
async function getPrefs(user) {
  const doc = await User.findOne({ clerkId: user.id }).select("emailPrefs").lean();
  const saved = doc?.emailPrefs ?? {};
  return Object.entries(EMAIL_GROUPS).map(([key, label2]) => ({ key, label: label2, email: saved[key] !== false }));
}
async function setPrefs(user, input) {
  const set = Object.fromEntries(Object.entries(input).map(([k, v]) => [`emailPrefs.${k}`, v]));
  if (Object.keys(set).length) await User.updateOne({ clerkId: user.id }, { $set: set });
  return getPrefs(user);
}

// src/routes/notifications.ts
var notificationsRouter = Router8();
notificationsRouter.get("/", async (req, res) => {
  res.json(await inbox2(req.user));
});
notificationsRouter.post("/read", async (req, res) => {
  res.json(await markRead(req.user, readSchema.parse(req.body ?? {}).ids));
});
notificationsRouter.get("/preferences", async (req, res) => {
  res.json(await getPrefs(req.user));
});
notificationsRouter.patch("/preferences", async (req, res) => {
  res.json(await setPrefs(req.user, prefsSchema.parse(req.body)));
});
notificationsRouter.get("/:id/email", async (req, res) => {
  res.json(await emailPreview(req.user, req.params.id));
});

// src/routes/cron.ts
import { createHash, timingSafeEqual } from "node:crypto";
import { Router as Router9 } from "express";

// src/services/lifecycleService.ts
async function sweepOverdue(now = /* @__PURE__ */ new Date()) {
  await LeaveRequest.updateMany({ stageSince: null }, [{ $set: { stageSince: "$updatedAt" } }], { updatePipeline: true });
  const plannedOnly = LEAVE_TYPES.filter((t) => t.backdateDays === 0).map((t) => t.code);
  const missed = await LeaveRequest.find({ status: { $in: OPEN_STATUSES }, leaveType: { $in: plannedOnly }, fromDate: { $lt: orgToday(now) } }).lean();
  let expired2 = 0;
  for (const r of missed) {
    try {
      const updated = await applyTransition(r, { status: "EXPIRED", stage: r.stage });
      await record(SYSTEM, { requestId: r._id, action: "EXPIRED", fromStatus: r.status, toStatus: "EXPIRED" });
      await expired(updated);
      expired2++;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
    }
  }
  const withManager = await LeaveRequest.find({ status: "PENDING_MANAGER", escalatedAt: null, $expr: { $ne: ["$managerId", "$hodId"] } }).lean();
  let escalated2 = 0;
  for (const r of (await withProgress(withManager)).filter((x) => x.progress.sla === "LATE")) {
    const updated = await LeaveRequest.findOneAndUpdate({ _id: r._id, version: r.version, status: "PENDING_MANAGER" }, { $set: { escalatedAt: now }, $inc: { version: 1 } }, { returnDocument: "after" }).lean();
    if (!updated) continue;
    await record(SYSTEM, { requestId: r._id, action: "ESCALATED", fromStatus: r.status, toStatus: r.status });
    await escalated(updated);
    escalated2++;
  }
  return { expired: expired2, escalated: escalated2 };
}
async function sendDigests() {
  const today = orgToday();
  const open = await LeaveRequest.find({ status: { $in: ["PENDING_MANAGER", "PENDING_HOD"] } }).lean();
  const waiting = await withProgress(open);
  const approvers = [...new Set(waiting.map((r) => r.progress.next.id))];
  for (const id of approvers) {
    const mine = waiting.filter((r) => r.progress.next.id === id);
    const off = await LeaveRequest.distinct("employeeName", { managerId: id, status: "APPROVED", fromDate: { $lte: today }, toDate: { $gte: today } });
    await digest(id, mine.length, mine.filter((r) => r.progress.sla === "LATE").length, off);
  }
  return approvers.length;
}

// src/services/demoService.ts
import mongoose from "mongoose";
var resetDemo = () => withLock("demo-reset", rebuild, 12e4);
async function rebuild() {
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const demoUsers = await User.find({ email: /\+clerk_test@vista-demo\.com$/ }).lean();
  const demo = Object.fromEntries(demoUsers.map((u) => [u.email.split("+")[0], u]));
  if (!demo.admin || !demo.manager || !demo.employee) return null;
  const oldIds = (await User.find({ clerkId: /^seed_/ }).select("clerkId").lean()).map((u) => u.clerkId);
  const loginIds = demoUsers.map((u) => u.clerkId);
  const demoIds = [...oldIds, ...loginIds];
  const oldRequests = (await LeaveRequest.find({ employeeId: { $in: demoIds } }).select("_id").lean()).map((r) => r._id);
  await Promise.all([
    // Everything visitors did as a demo person, but not the history of a real person's request.
    AuditLog.deleteMany({ $or: [{ requestId: { $in: oldRequests } }, { actorId: { $in: demoIds }, requestId: null }] }),
    LeaveDocument.deleteMany({ ownerId: { $in: demoIds } }),
    LeaveRequest.deleteMany({ _id: { $in: oldRequests } }),
    Notification.deleteMany({ userId: { $in: demoIds } }),
    BalanceAdjustment.deleteMany({ userId: { $in: demoIds } }),
    TeamRequest.deleteMany({ employeeId: { $in: demoIds } }),
    Invite.deleteMany({ invitedBy: { $in: loginIds }, claimedBy: null }),
    Settings.updateOne(
      { _id: "org", $or: [{ updatedById: { $in: loginIds } }, { updatedById: { $in: [null, ""] }, updatedBy: { $in: demoUsers.map((u) => u.name) } }] },
      { $unset: { longLeaveThresholdDays: 1, cancelNoticeDays: 1, approvalSlaDays: 1, quotas: 1, updatedBy: 1, updatedById: 1 } }
    )
  ]);
  await User.deleteMany({ clerkId: /^seed_/ });
  forgetPolicy();
  const ids = Object.fromEntries(Object.entries(demo).map(([key, u]) => [key, u.clerkId]));
  for (const d of DEMO_LOGINS) if (demo[d.key]) await User.updateOne({ clerkId: ids[d.key] }, { $set: demoProfile(d, ids) });
  loginIds.forEach(forgetUser);
  const admin = demo.admin;
  const people = [];
  const users = [];
  let code = 10;
  function addPerson(name, role, department, managerId) {
    const clerkId = `seed_${name.toLowerCase().replace(/[^a-z]+/g, "_")}`;
    const p = { clerkId, name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@vista-demo.com`, role, department, managerId, hodId: admin.clerkId };
    const titles = { Engineering: "Software Engineer", Operations: "Operations Analyst", "Customer Experience": "CX Specialist", "Product & Design": "Product Designer" };
    users.push({ ...p, employeeCode: `VST-${String(code++).padStart(4, "0")}`, jobTitle: role === "MANAGER" ? `${department} Manager` : titles[department] ?? "Associate", location: pick(["Bengaluru", "Mumbai", "Pune", "Hyderabad"]) });
    people.push(p);
    return p;
  }
  const meera = { clerkId: demo.manager.clerkId, name: demo.manager.name, email: demo.manager.email, role: "MANAGER", department: "Engineering", managerId: admin.clerkId, hodId: admin.clerkId };
  const karan = addPerson("Karan Shah", "MANAGER", "Operations", admin.clerkId);
  const fatima = addPerson("Fatima Khan", "MANAGER", "Customer Experience", admin.clerkId);
  const rohit = addPerson("Rohit Bhat", "MANAGER", "Product & Design", admin.clerkId);
  const teams = [
    [meera, ["Priya Nair", "Rahul Gupta", "Sneha Reddy", "Vikram Das", "Ananya Iyer"]],
    [karan, ["Rohan Kulkarni", "Divya Menon", "Kabir Singh", "Isha Patel"]],
    [fatima, ["Nikhil Joshi", "Pooja Hegde", "Siddharth Rao", "Tara D\u2019Souza"]],
    [rohit, ["Yash Agarwal", "Zoya Mirza", "Aman Verma"]]
  ];
  for (const [mgr, names] of teams) for (const n3 of names) addPerson(n3, "EMPLOYEE", mgr.department, mgr.clerkId);
  await User.insertMany(users);
  const nameOf = (id) => id === meera.clerkId ? meera.name : id === admin.clerkId ? admin.name : people.find((p) => p.clerkId === id)?.name ?? "";
  const roleOf = (id) => id === admin.clerkId ? "ADMIN" : id === meera.clerkId || people.some((p) => p.clerkId === id && p.role === "MANAGER") ? "MANAGER" : "EMPLOYEE";
  const today = orgToday();
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 60>>stream\nBT /F1 14 Tf 20 60 Td (Medical certificate - sample) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF");
  const REASONS = {
    ANNUAL: ["Family wedding in Mysuru", "Trip to Coorg with family", "Visiting parents in Kochi", "Goa holiday", "Sister\u2019s engagement", "Diwali at home in Jaipur"],
    SICK: ["Viral fever", "Migraine", "Dental surgery recovery", "Food poisoning"],
    CASUAL: ["Passport appointment", "House shifting", "Bank work", "Parent-teacher meeting", "Car service and RTO visit"],
    BEREAVEMENT: ["Grandmother passed away"],
    PET: ["Adopted a puppy"]
  };
  const COMMENTS = { ok: ["Enjoy!", "Approved, have a good break.", "Take care, get well soon.", "Approved. Please hand over to the team.", ""], no: ["Quarter-end close that week, can you move it by a week?", "Release freeze, please pick other dates.", "Two others are already off then."] };
  const plans = [];
  const workerPool = [...people.filter((p) => p.role === "EMPLOYEE"), ...[karan, fatima, rohit]];
  const holidays = await holidayMap(addDays(today, -400), addDays(today, 60));
  const weekday = (d) => {
    while (isWeekend(d) || holidays.has(formatDay(d))) d = addDays(d, 1);
    return d;
  };
  for (const p of workerPool) {
    const n3 = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < n3; i++) {
      const type = pick(["ANNUAL", "ANNUAL", "CASUAL", "CASUAL", "SICK", "SICK"]);
      const from = weekday(addDays(today, -Math.floor(20 + rand() * 280)));
      const len = type === "ANNUAL" ? Math.floor(rand() * 3) : 0;
      const roll = rand();
      plans.push({ emp: p, type, from, to: addDays(from, len), status: roll < 0.8 ? "APPROVED" : roll < 0.9 ? "REJECTED" : "CANCELLED" });
    }
  }
  plans.push({ emp: people.find((p) => p.name === "Priya Nair"), type: "ANNUAL", from: weekday(addDays(today, -60)), to: addDays(weekday(addDays(today, -60)), 6), status: "APPROVED", doc: true });
  plans.push({ emp: people.find((p) => p.name === "Pooja Hegde"), type: "BEREAVEMENT", from: weekday(addDays(today, -95)), to: addDays(weekday(addDays(today, -95)), 2), status: "APPROVED" });
  plans.push({ emp: people.find((p) => p.name === "Yash Agarwal"), type: "PET", from: weekday(addDays(today, -40)), to: weekday(addDays(today, -40)), status: "APPROVED" });
  plans.push({ emp: people.find((p) => p.name === "Rahul Gupta"), type: "SICK", from: addDays(today, -1), to: today, status: "APPROVED", daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === "Isha Patel"), type: "ANNUAL", from: addDays(today, -2), to: addDays(today, 3), status: "APPROVED", doc: true, daysAgo: 12 });
  plans.push({ emp: people.find((p) => p.name === "Nikhil Joshi"), type: "CASUAL", from: weekday(addDays(today, 4)), to: weekday(addDays(today, 4)), status: "APPROVED", daysAgo: 3 });
  plans.push({ emp: people.find((p) => p.name === "Zoya Mirza"), type: "ANNUAL", from: weekday(addDays(today, 5)), to: addDays(weekday(addDays(today, 5)), 1), status: "APPROVED", daysAgo: 5 });
  plans.push({ emp: people.find((p) => p.name === "Sneha Reddy"), type: "ANNUAL", from: weekday(addDays(today, 17)), to: addDays(weekday(addDays(today, 17)), 4), status: "PENDING_MANAGER", doc: true, daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === "Vikram Das"), type: "CASUAL", from: weekday(addDays(today, 6)), to: weekday(addDays(today, 6)), status: "PENDING_MANAGER", daysAgo: 0 });
  plans.push({ emp: people.find((p) => p.name === "Ananya Iyer"), type: "SICK", from: weekday(addDays(today, 10)), to: weekday(addDays(today, 10)), status: "PENDING_MANAGER", daysAgo: 0 });
  plans.push({ emp: people.find((p) => p.name === "Priya Nair"), type: "ANNUAL", from: weekday(addDays(today, 24)), to: addDays(weekday(addDays(today, 24)), 1), status: "INFO_REQUESTED", info: "Who is covering the sprint demo that Friday?", daysAgo: 2 });
  plans.push({ emp: people.find((p) => p.name === "Kabir Singh"), type: "ANNUAL", from: weekday(addDays(today, 14)), to: addDays(weekday(addDays(today, 14)), 4), status: "PENDING_HOD", doc: true, daysAgo: 2 });
  plans.push({ emp: people.find((p) => p.name === "Siddharth Rao"), type: "ANNUAL", from: weekday(addDays(today, 31)), to: addDays(weekday(addDays(today, 31)), 6), status: "PENDING_HOD", doc: true, daysAgo: 3 });
  plans.push({ emp: people.find((p) => p.name === "Divya Menon"), type: "CASUAL", from: weekday(addDays(today, 8)), to: weekday(addDays(today, 8)), status: "PENDING_MANAGER", daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === "Aman Verma"), type: "SICK", from: weekday(addDays(today, -3)), to: weekday(addDays(today, -3)), status: "PENDING_MANAGER", daysAgo: 2 });
  plans.push({ emp: people.find((p) => p.name === "Rohan Kulkarni"), type: "ANNUAL", from: weekday(addDays(today, 12)), to: weekday(addDays(today, 12)), status: "PENDING_MANAGER", escalated: true, daysAgo: 7 });
  const arjun = { clerkId: demo.employee.clerkId, name: demo.employee.name, email: demo.employee.email, managerId: meera.clerkId, department: "Engineering" };
  plans.push({ emp: arjun, type: "CASUAL", from: weekday(addDays(today, -45)), to: weekday(addDays(today, -45)), status: "APPROVED" });
  plans.push({ emp: arjun, type: "ANNUAL", from: weekday(addDays(today, 38)), to: weekday(addDays(today, 38)), status: "PENDING_MANAGER", daysAgo: 1 });
  plans.push({ emp: arjun, type: "SICK", from: weekday(addDays(today, -120)), to: weekday(addDays(today, -120)), status: "APPROVED" });
  const requests = [];
  const documents = [];
  const audits = [];
  for (const p of plans) {
    if (plans.slice(0, plans.indexOf(p)).some((o) => o.emp.clerkId === p.emp.clerkId && o.from <= p.to && o.to >= p.from)) continue;
    const mgrId = p.emp.managerId;
    const isManager = mgrId === admin.clerkId;
    const cal = calendarDays(p.from, p.to);
    const days2 = breakdown(p.from, p.to, holidays);
    const work = days2.working;
    if (!work) continue;
    const longLeave = cal > 3;
    const requiresHod = longLeave && !isManager;
    const submittedAt = new Date(Math.min(addDays(p.from, -(3 + Math.floor(rand() * 10))).getTime(), addDays(today, -(p.daysAgo ?? 0)).getTime()) + 10 * 36e5 + Math.floor(rand() * 6) * 36e5);
    const reason = pick(REASONS[p.type] ?? ["Personal"]);
    const _id = new mongoose.Types.ObjectId();
    const docIds = [];
    if (p.doc || longLeave) {
      const docId = new mongoose.Types.ObjectId();
      documents.push({ _id: docId, ownerId: p.emp.clerkId, requestId: _id, filename: p.type === "SICK" ? "medical-certificate.pdf" : "travel-itinerary.pdf", mimeType: "application/pdf", size: pdf.length, data: pdf });
      docIds.push(docId);
    }
    const stage = p.status === "PENDING_HOD" || p.status === "APPROVED" && requiresHod ? "HOD" : "MANAGER";
    let t = Math.min(submittedAt.getTime(), Date.now() - 12e4);
    const step = () => t = Math.min(Date.now() - 6e4, t + (1 + Math.floor(rand() * 20)) * 36e5);
    const log = (actorId, action, from, to, comment = "") => audits.push({ requestId: _id, actorId, actorName: nameOf(actorId) || p.emp.name, actorRole: actorId === p.emp.clerkId ? isManager ? "MANAGER" : "EMPLOYEE" : roleOf(actorId), action, fromStatus: from, toStatus: to, comment, meta: {}, at: new Date(t) });
    log(p.emp.clerkId, "SUBMITTED", null, "PENDING_MANAGER", reason);
    let lastComment = "";
    if (p.status === "INFO_REQUESTED") {
      step();
      log(mgrId, "INFO_REQUESTED", "PENDING_MANAGER", "INFO_REQUESTED", p.info);
      lastComment = p.info ?? "";
    }
    if (["APPROVED", "PENDING_HOD", "REJECTED", "CANCELLED"].includes(p.status)) {
      if (p.status === "REJECTED") {
        step();
        lastComment = pick(COMMENTS.no);
        log(mgrId, "REJECTED", "PENDING_MANAGER", "REJECTED", lastComment);
      } else if (p.status === "CANCELLED") {
        step();
        log(p.emp.clerkId, "CANCELLED", "PENDING_MANAGER", "CANCELLED");
      } else if (requiresHod) {
        step();
        log(mgrId, "APPROVED_BY_MANAGER", "PENDING_MANAGER", "PENDING_HOD", "Fine from my side.");
        if (p.status === "APPROVED") {
          step();
          lastComment = pick(COMMENTS.ok);
          log(admin.clerkId, "APPROVED", "PENDING_HOD", "APPROVED", lastComment);
        }
      } else {
        step();
        lastComment = pick(COMMENTS.ok);
        log(mgrId, "APPROVED", "PENDING_MANAGER", "APPROVED", lastComment);
      }
    }
    if (p.escalated) {
      t = Date.now() - 6 * 36e5;
      audits.push({ requestId: _id, actorId: "system", actorName: "Vista", actorRole: "SYSTEM", action: "ESCALATED", fromStatus: p.status, toStatus: p.status, comment: "", meta: {}, at: new Date(t) });
    }
    requests.push({
      _id,
      employeeId: p.emp.clerkId,
      employeeName: p.emp.name,
      employeeEmail: p.emp.email,
      department: p.emp.department,
      managerId: mgrId,
      hodId: admin.clerkId,
      leaveType: p.type,
      fromDate: p.from,
      toDate: p.to,
      calendarDays: cal,
      workingDays: work,
      reason,
      documentIds: docIds,
      requiresHod,
      status: p.status,
      stage,
      lastComment,
      version: 1,
      yearSplit: days2.byYear,
      holidays: days2.holidays,
      stageSince: p.escalated ? submittedAt : new Date(t),
      escalatedAt: p.escalated ? new Date(t) : null,
      lastReminderAt: null,
      createdAt: submittedAt,
      updatedAt: new Date(t)
    });
  }
  await Promise.all([LeaveRequest.insertMany(requests), LeaveDocument.insertMany(documents), AuditLog.insertMany(audits)]);
  await BalanceAdjustment.insertMany([arjun, people.find((p) => p.name === "Kabir Singh")].map((p) => ({ userId: p.clerkId, leaveType: "COMPOFF", year: today.getUTCFullYear(), days: 1, kind: "COMP_OFF", reason: "Worked on the release weekend", byId: admin.clerkId, byName: admin.name })));
  for (const r of await LeaveRequest.find({ status: { $in: ["PENDING_MANAGER", "PENDING_HOD"] }, employeeId: { $in: [...people.map((p) => p.clerkId), arjun.clerkId] } }).lean()) {
    if (r.escalatedAt) await escalated(r);
    else if (r.status === "PENDING_HOD") await leaveDecided(r, nameOf(r.managerId), "");
    else await leaveSubmitted(r);
  }
  return { people: people.length + demoUsers.length, requests: requests.length, audit: audits.length };
}

// src/routes/cron.ts
var cronRouter = Router9();
var hash = (s) => createHash("sha256").update(s).digest();
cronRouter.get("/daily", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new AppError("NOT_CONFIGURED", 503, "CRON_SECRET is not set.");
  if (!timingSafeEqual(hash(req.header("authorization") ?? ""), hash(`Bearer ${secret}`))) {
    throw new AppError("UNAUTHENTICATED", 401, "Not allowed.");
  }
  const overdue = await sweepOverdue();
  const demo = await resetDemo();
  const digests = await sendDigests();
  console.log("Daily job", { overdue, demo, digests });
  res.json({ overdue, demo, digests });
});

// src/db.ts
import mongoose2 from "mongoose";
var connection = null;
function connectDb(uri = process.env.MONGODB_URI) {
  if (!uri) throw new Error("MONGODB_URI is missing. Copy .env.example to .env and fill it in.");
  connection ??= mongoose2.connect(uri, { dbName: "vista", serverSelectionTimeoutMS: 1e4 }).catch((err) => {
    connection = null;
    throw err;
  });
  return connection;
}

// src/createApp.ts
function createApp(options = {}) {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: options.clientOrigin ?? "http://localhost:5173", credentials: true }));
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => res.json({ ok: true, service: "vista", time: (/* @__PURE__ */ new Date()).toISOString() }));
  if (options.connect !== false) {
    app.use("/api", async (_req, _res, next) => {
      await connectDb();
      next();
    });
  }
  app.use("/api/cron", cronRouter);
  if (process.env.NODE_ENV !== "test") app.use(clerkMiddleware());
  app.use("/api", requireAuth, hideEmailsFromDemo);
  app.use("/api", metaRouter);
  app.use("/api/leaves", leavesRouter);
  app.use("/api/approvals", approvalsRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/team", teamRouter);
  app.use("/api", adminRouter);
  app.use("/api", profileRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "That API route does not exist." } });
  });
  app.use(errorHandler);
  return app;
}

// src/vercelApp.ts
var vercelApp_default = createApp({ clientOrigin: process.env.CLIENT_ORIGIN });
export {
  vercelApp_default as default
};
