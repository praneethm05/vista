import type { Types } from 'mongoose';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import type { LeaveRequestDoc } from '../models/LeaveRequest.js';
import { getLeaveType, type LeaveTypeCode } from '../domain/leaveTypes.js';
import { SYSTEM, record } from '../services/auditService.js';
import { delegateOf } from '../services/delegationService.js';
import { appUrl, sendEmail } from './mailService.js';
import type { EmailContent } from './template.js';

/** Who gets told what, at each step. Every message lands in the notification centre; email follows the person's choices. */

export const EMAIL_GROUPS = {
  approvals: 'Requests that need my decision',
  decisions: 'Updates on my own leave',
  reminders: 'Reminders and escalations',
  team: 'Team requests and team changes',
} as const;
export type EmailGroup = keyof typeof EMAIL_GROUPS;

const fmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const range = (r: LeaveRequestDoc) => {
  const a = fmt.format(new Date(r.fromDate));
  const b = fmt.format(new Date(r.toDate));
  return a === b ? a : `${a} – ${b}`;
};
const typeLabel = (r: LeaveRequestDoc) => getLeaveType(r.leaveType as LeaveTypeCode).label;
const days = (r: LeaveRequestDoc) => `${r.workingDays} working day${r.workingDays === 1 ? '' : 's'}`;
const rows = (r: LeaveRequestDoc): [string, string][] => [
  ['Employee', r.employeeName],
  ['Leave type', typeLabel(r)],
  ['Dates', range(r)],
  ['Duration', days(r)],
  ['Approval', r.requiresHod ? 'Manager, then HOD' : 'One approval'],
];

interface Message {
  kind: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'INFO' | 'REMINDER' | 'ESCALATION' | 'EXPIRED' | 'TEAM' | 'POLICY' | 'DIGEST';
  group: EmailGroup;
  title: string;
  body: string;
  link: string;
  subject: string;
  email: Omit<EmailContent, 'title' | 'cta'> & { title?: string; cta: string };
  requestId?: Types.ObjectId;
}

/** The approver, and whoever is deciding in their place today. */
async function tellApprover(userId: string, m: Message) {
  await tell(userId, m);
  const delegate = await delegateOf(userId).catch(() => null);
  if (delegate) await tell(delegate, m);
}

/** Never throws: telling someone about a leave action must not undo the action. */
async function tell(userId: string, m: Message) {
  try {
    const user = await User.findOne({ clerkId: userId }).select('email name emailPrefs').lean();
    const { cta, ...email } = m.email;
    const content: EmailContent = { ...email, title: m.email.title ?? m.title, cta: { label: cta, url: appUrl(m.link) } };
    const wantsEmail = (user?.emailPrefs as Record<string, boolean> | undefined)?.[m.group] !== false;
    const status = !user?.email ? 'NONE' : wantsEmail ? await sendEmail(user.email, m.subject, content) : 'OFF';
    await Notification.create({ userId, kind: m.kind, title: m.title, body: m.body, link: m.link, email: { status, subject: m.subject, content: status === 'PREVIEW' ? content : null } });
    if (user?.email) await record(SYSTEM, { requestId: m.requestId, action: 'EMAIL', meta: { to: user.name, subject: m.subject, status } });
  } catch (err) {
    console.error('Notification failed:', (err as Error).message);
  }
}

/** For people who don't have an account yet. */
export async function emailOnly(to: { name: string; email: string }, subject: string, content: EmailContent) {
  const status = await sendEmail(to.email, subject, content);
  await record(SYSTEM, { action: 'EMAIL', meta: { to: to.name, subject, status } });
}

export async function leaveSubmitted(r: LeaveRequestDoc, edited = false) {
  const verb = edited ? 'changed their request for' : 'requested';
  await tellApprover(r.managerId, {
    kind: 'SUBMITTED', group: 'approvals', requestId: r._id, link: `/approvals/${r._id}`,
    title: `${r.employeeName} ${verb} ${typeLabel(r).toLowerCase()}`, body: `${range(r)} · ${days(r)}`,
    subject: `${r.employeeName} ${verb} ${days(r)} off`,
    email: {
      preheader: `${typeLabel(r)} · ${range(r)}: needs your decision`, eyebrow: 'Needs your decision',
      intro: r.requiresHod ? 'Because of its length, it goes to the HOD after you approve it.' : 'Review the request and approve, reject or ask for more information.',
      status: { label: 'Waiting for you', tone: 'pending' }, rows: rows(r), quote: { by: r.employeeName, text: r.reason }, cta: 'Review request',
    },
  });
}

export async function leaveDecided(r: LeaveRequestDoc, actorName: string, comment: string) {
  const quote = comment ? { by: actorName, text: comment } : undefined;
  const own = { group: 'decisions' as const, requestId: r._id, link: `/leaves/${r._id}` };
  if (r.status === 'PENDING_HOD') {
    await tell(r.employeeId, {
      ...own, kind: 'APPROVED', title: 'Your manager approved your leave', body: `${range(r)} · now with the HOD for the final approval`,
      subject: 'Your leave is approved by your manager · now with the HOD',
      email: {
        preheader: `${range(r)}: one more approval to go`, eyebrow: 'Leave update', title: 'Manager approved · one step left',
        intro: `${actorName} approved your leave. Because of its length, the HOD gives the final approval.`,
        status: { label: 'With HOD', tone: 'hod' }, rows: rows(r), quote, cta: 'Track request',
      },
    });
    await tellApprover(r.hodId, {
      kind: 'SUBMITTED', group: 'approvals', requestId: r._id, link: `/approvals/${r._id}`,
      title: `${r.employeeName}'s leave needs your final approval`, body: `${range(r)} · ${days(r)} · approved by ${actorName}`,
      subject: `${r.employeeName}'s leave needs final approval`,
      email: {
        preheader: `${days(r)} · approved by manager`, eyebrow: 'Needs your decision', title: `Final approval: ${r.employeeName}`,
        intro: `${actorName} approved this request. It needs your final approval as HOD.`,
        status: { label: 'Waiting for you', tone: 'hod' }, rows: rows(r), quote: { by: r.employeeName, text: r.reason }, cta: 'Review request',
      },
    });
    return;
  }
  const texts = {
    APPROVED: { kind: 'APPROVED', subject: `Approved: your leave on ${range(r)}`, title: 'Your leave is approved', tone: 'approved', label: 'Approved', cta: 'View request', intro: `${actorName} approved your leave. Hasta la vista, enjoy your time off!` },
    REJECTED: { kind: 'REJECTED', subject: 'Your leave request was not approved', title: 'Your leave was not approved', tone: 'rejected', label: 'Rejected', cta: 'View request', intro: `${actorName} could not approve this request. Their note is below; the days are back in your balance and you can apply for other dates.` },
    INFO_REQUESTED: { kind: 'INFO', subject: 'More information needed for your leave', title: `${actorName} has a question about your leave`, tone: 'info', label: 'Info needed', cta: 'Reply now', intro: `${actorName} needs a little more information before deciding. Reply from the request page.` },
  } as const;
  const t = texts[r.status as keyof typeof texts];
  if (!t) return;
  await tell(r.employeeId, {
    ...own, kind: t.kind, title: t.title, body: comment ? `${range(r)} · “${comment}”` : range(r), subject: t.subject,
    email: { preheader: `${typeLabel(r)} · ${range(r)}`, eyebrow: 'Leave update', intro: t.intro, status: { label: t.label, tone: t.tone }, rows: rows(r), quote, cta: t.cta },
  });
}

export async function infoProvided(r: LeaveRequestDoc, reply: string) {
  await tellApprover(r.status === 'PENDING_HOD' ? r.hodId : r.managerId, {
    kind: 'INFO', group: 'approvals', requestId: r._id, link: `/approvals/${r._id}`,
    title: `${r.employeeName} replied to your question`, body: `“${reply.slice(0, 120)}”`, subject: `${r.employeeName} replied to your question`,
    email: { preheader: reply.slice(0, 90), eyebrow: 'Needs your decision', intro: 'The request is back in your queue.', status: { label: 'Waiting for you', tone: 'pending' }, rows: rows(r), quote: { by: r.employeeName, text: reply }, cta: 'Review request' },
  });
}

export async function reminder(r: LeaveRequestDoc) {
  await tellApprover(r.status === 'PENDING_HOD' ? r.hodId : r.managerId, {
    kind: 'REMINDER', group: 'reminders', requestId: r._id, link: `/approvals/${r._id}`,
    title: `Reminder: ${r.employeeName} is waiting for your decision`, body: `${typeLabel(r)} · ${range(r)}`, subject: `Reminder: ${r.employeeName}'s leave request`,
    email: { preheader: `${typeLabel(r)} · ${range(r)}`, eyebrow: 'Reminder', intro: `${r.employeeName} asked us to remind you about this request.`, status: { label: 'Waiting for you', tone: 'pending' }, rows: rows(r), cta: 'Review request' },
  });
}

export async function escalated(r: LeaveRequestDoc) {
  await tell(r.hodId, {
    kind: 'ESCALATION', group: 'reminders', requestId: r._id, link: `/approvals/${r._id}`,
    title: `${r.employeeName}'s request is late and was escalated to you`, body: `${range(r)} · the manager has not decided in time`, subject: `Escalated: ${r.employeeName}'s leave request`,
    email: { preheader: 'The manager has not decided in time', eyebrow: 'Escalation', intro: 'The manager has not decided within the expected time. They still can, or you can decide instead.', status: { label: 'Late', tone: 'rejected' }, rows: rows(r), cta: 'Review request' },
  });
  await tell(r.employeeId, {
    kind: 'ESCALATION', group: 'decisions', requestId: r._id, link: `/leaves/${r._id}`,
    title: 'Your request was escalated to the HOD', body: `${range(r)} · your manager has not decided in time`, subject: 'Your leave request was escalated',
    email: { preheader: range(r), eyebrow: 'Leave update', intro: 'Your manager has not decided within the expected time, so the HOD has been told and can decide instead. You don’t need to do anything.', status: { label: 'Escalated', tone: 'hod' }, rows: rows(r), cta: 'Track request' },
  });
}

export async function expired(r: LeaveRequestDoc) {
  await tell(r.employeeId, {
    kind: 'EXPIRED', group: 'decisions', requestId: r._id, link: `/leaves/${r._id}`,
    title: 'Your request expired without a decision', body: `${range(r)} · the days are back in your balance`, subject: 'Your leave request expired',
    email: { preheader: range(r), eyebrow: 'Leave update', intro: 'The start date passed before anyone decided, so this request is closed and the days are back in your balance. If you did take this time off, please talk to your manager.', status: { label: 'Expired', tone: 'neutral' }, rows: rows(r), cta: 'View request' },
  });
}

/** Low-risk leave approved by the rule: the employee hears the result, the manager is kept informed. */
export async function autoApproved(r: LeaveRequestDoc) {
  await leaveDecided(r, 'Vista', '');
  await tell(r.managerId, {
    kind: 'TEAM', group: 'team', requestId: r._id, link: `/approvals/${r._id}`,
    title: `${r.employeeName}'s leave was approved automatically`, body: `${range(r)} · ${days(r)} · nobody else is off`, subject: `Approved automatically: ${r.employeeName}`,
    email: { preheader: range(r), eyebrow: 'Team update', intro: 'This was short, ordinary leave with nobody else in the team away, so the leave policy approved it. There is nothing for you to do.', status: { label: 'Approved', tone: 'approved' }, rows: rows(r), cta: 'View request' },
  });
}

export async function covering(coverId: string, r: LeaveRequestDoc, items: string[]) {
  await tell(coverId, {
    kind: 'TEAM', group: 'team', requestId: r._id, link: '/calendar',
    title: `${r.employeeName} asked you to cover for them`, body: `${range(r)}${items.length ? ` · ${items.join('; ')}`.slice(0, 200) : ''}`, subject: `You are covering for ${r.employeeName}`,
    email: { preheader: range(r), eyebrow: 'Handover', intro: `${r.employeeName} named you as their cover while they are away.`, rows: [['Dates', range(r)], ...items.map((t, i): [string, string] => [`Task ${i + 1}`, t])], cta: 'Open the calendar' },
  });
}

/** One morning message instead of many: what is waiting and who is out. */
export async function digest(userId: string, waiting: number, late: number, off: string[]) {
  const title = `${waiting} leave request${waiting === 1 ? ' is' : 's are'} waiting for you`;
  const body = [late ? `${late} past the deadline` : '', off.length ? `Off today: ${off.join(', ')}` : 'Everyone is in today'].filter(Boolean).join(' · ');
  await tell(userId, {
    kind: 'DIGEST', group: 'reminders', link: '/approvals', title, body, subject: title,
    email: { preheader: body, eyebrow: 'Your day', intro: body, cta: 'Open approvals' },
  });
}

export async function leaveWithdrawn(r: LeaveRequestDoc) {
  await tell(r.managerId, {
    kind: 'TEAM', group: 'team', requestId: r._id, link: `/approvals/${r._id}`,
    title: `${r.employeeName} took back approved leave`, body: `${range(r)} is no longer off`, subject: `${r.employeeName} took back approved leave`,
    email: { preheader: `${range(r)} is no longer off`, eyebrow: 'Team update', title: `${r.employeeName} will be working after all`, intro: 'They withdrew leave you had approved. Their balance has been restored automatically.', status: { label: 'Withdrawn', tone: 'neutral' }, rows: rows(r), cta: 'View request' },
  });
}

export async function joinRequested(managerId: string, employeeName: string, employeeEmail: string, message: string) {
  await tell(managerId, {
    kind: 'TEAM', group: 'team', link: '/team', title: `${employeeName} wants to join your team`, body: message, subject: `${employeeName} wants to join your team`,
    email: { preheader: 'Accept or decline in Vista', eyebrow: 'Team request', intro: 'Once you accept, they can apply for leave and their requests will come to you.', status: { label: 'Waiting for you', tone: 'pending' }, rows: [['Name', employeeName], ['Email', employeeEmail]], quote: message ? { by: employeeName, text: message } : undefined, cta: 'Open team requests' },
  });
}

export async function joinDecided(employeeId: string, managerName: string, accepted: boolean, comment: string) {
  await tell(employeeId, {
    kind: 'TEAM', group: 'team', link: accepted ? '/apply' : '/', title: accepted ? `You are in ${managerName}'s team` : `${managerName} declined your team request`,
    body: comment || (accepted ? 'You can now apply for leave.' : 'You can ask another manager.'), subject: accepted ? `You're in ${managerName}'s team` : 'Your team request was declined',
    email: {
      preheader: accepted ? 'You can now apply for leave' : 'You can ask another manager', eyebrow: 'Team update',
      intro: accepted ? 'You can now apply for leave in Vista. Your requests go to your manager first.' : 'You can search for another manager and send a new request.',
      status: { label: accepted ? 'Accepted' : 'Declined', tone: accepted ? 'approved' : 'rejected' }, quote: comment ? { by: managerName, text: comment } : undefined, cta: accepted ? 'Apply for leave' : 'Find your manager',
    },
  });
}

/** Policy changes affect everyone, so they are in-app only rather than an email to the whole company. */
export async function policyChanged(actorId: string) {
  try {
    const people = await User.find({ clerkId: { $ne: actorId }, active: { $ne: false } }).select('clerkId').lean();
    await Notification.insertMany(people.map((p) => ({ userId: p.clerkId, kind: 'POLICY', title: 'The leave policy changed', body: 'Quotas or approval rules were updated. Your balances already reflect it.', link: '/' })));
  } catch (err) {
    console.error('Notification failed:', (err as Error).message);
  }
}
