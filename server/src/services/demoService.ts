import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { LeaveRequest, type LeaveRequestDoc } from '../models/LeaveRequest.js';
import { AuditLog } from '../models/AuditLog.js';
import { LeaveDocument } from '../models/Document.js';
import { Notification } from '../models/Notification.js';
import { BalanceAdjustment } from '../models/BalanceAdjustment.js';
import { TeamRequest } from '../models/TeamRequest.js';
import { Invite } from '../models/Invite.js';
import { Settings } from '../models/Settings.js';
import { DEMO_LOGINS, demoProfile } from '../domain/demo.js';
import { addDays, breakdown, calendarDays, formatDay, isWeekend, orgToday } from '../domain/dates.js';
import { forgetUser } from '../auth/requireAuth.js';
import { forgetPolicy } from './settingsService.js';
import { holidayMap } from './holidayService.js';
import { withLock } from './lockService.js';
import * as notify from '../mail/notifications.js';

/**
 * Puts the demo company back to a known state, with every date relative to today, so the queues never go stale.
 * Runs every night (routes/cron.ts) and by hand with `npm run seed:org`.
 * It removes only demo data: seed_ people, the demo logins' own activity, and what they created. Real accounts are never touched.
 */
export const resetDemo = () => withLock('demo-reset', rebuild, 120_000);

async function rebuild() {
  // Deterministic randomness so every run produces the same company.
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

  // ── Clean previous seed data ────────────────────────────────────────────────
  const demoUsers = await User.find({ email: /\+clerk_test@vista-demo\.com$/ }).lean();
  const demo = Object.fromEntries(demoUsers.map((u) => [u.email.split('+')[0], u]));
  if (!demo.admin || !demo.manager || !demo.employee) return null; // no demo logins in this environment
  const oldIds = (await User.find({ clerkId: /^seed_/ }).select('clerkId').lean()).map((u) => u.clerkId);
  const loginIds = demoUsers.map((u) => u.clerkId);
  const demoIds = [...oldIds, ...loginIds];
  const oldRequests = (await LeaveRequest.find({ employeeId: { $in: demoIds } }).select('_id').lean()).map((r) => r._id);
  await Promise.all([
    // Everything visitors did as a demo person, but not the history of a real person's request.
    AuditLog.deleteMany({ $or: [{ requestId: { $in: oldRequests } }, { actorId: { $in: demoIds }, requestId: null }] }),
    LeaveDocument.deleteMany({ ownerId: { $in: demoIds } }),
    LeaveRequest.deleteMany({ _id: { $in: oldRequests } }),
    Notification.deleteMany({ userId: { $in: demoIds } }),
    BalanceAdjustment.deleteMany({ userId: { $in: demoIds } }),
    TeamRequest.deleteMany({ employeeId: { $in: demoIds } }),
    Invite.deleteMany({ invitedBy: { $in: loginIds }, claimedBy: null }),
    Settings.updateOne({ _id: 'org', $or: [{ updatedById: { $in: loginIds } }, { updatedById: { $in: [null, ''] }, updatedBy: { $in: demoUsers.map((u) => u.name) } }] },
      { $unset: { longLeaveThresholdDays: 1, cancelNoticeDays: 1, approvalSlaDays: 1, quotas: 1, updatedBy: 1, updatedById: 1 } }),
  ]);
  await User.deleteMany({ clerkId: /^seed_/ });
  forgetPolicy();

  // The logins themselves go back to how they started.
  const ids = Object.fromEntries(Object.entries(demo).map(([key, u]) => [key, u.clerkId]));
  for (const d of DEMO_LOGINS) if (demo[d.key]) await User.updateOne({ clerkId: ids[d.key] }, { $set: demoProfile(d, ids) });
  loginIds.forEach(forgetUser);

  // ── People ──────────────────────────────────────────────────────────────────
  const admin = demo.admin;
  type P = { clerkId: string; name: string; email: string; role: 'EMPLOYEE' | 'MANAGER'; department: string; managerId: string; hodId: string };
  const people: P[] = [];
  const users: Record<string, unknown>[] = [];
  let code = 10;
  function addPerson(name: string, role: P['role'], department: string, managerId: string) {
    const clerkId = `seed_${name.toLowerCase().replace(/[^a-z]+/g, '_')}`;
    const p: P = { clerkId, name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@vista-demo.com`, role, department, managerId, hodId: admin.clerkId };
    const titles: Record<string, string> = { Engineering: 'Software Engineer', Operations: 'Operations Analyst', 'Customer Experience': 'CX Specialist', 'Product & Design': 'Product Designer' };
    users.push({ ...p, employeeCode: `VST-${String(code++).padStart(4, '0')}`, jobTitle: role === 'MANAGER' ? `${department} Manager` : titles[department] ?? 'Associate', location: pick(['Bengaluru', 'Mumbai', 'Pune', 'Hyderabad']) });
    people.push(p);
    return p;
  }
  const meera = { clerkId: demo.manager.clerkId, name: demo.manager.name, email: demo.manager.email, role: 'MANAGER' as const, department: 'Engineering', managerId: admin.clerkId, hodId: admin.clerkId };

  const karan = addPerson('Karan Shah', 'MANAGER', 'Operations', admin.clerkId);
  const fatima = addPerson('Fatima Khan', 'MANAGER', 'Customer Experience', admin.clerkId);
  const rohit = addPerson('Rohit Bhat', 'MANAGER', 'Product & Design', admin.clerkId);
  const teams: [typeof meera | P, string[]][] = [
    [meera, ['Priya Nair', 'Rahul Gupta', 'Sneha Reddy', 'Vikram Das', 'Ananya Iyer']],
    [karan, ['Rohan Kulkarni', 'Divya Menon', 'Kabir Singh', 'Isha Patel']],
    [fatima, ['Nikhil Joshi', 'Pooja Hegde', 'Siddharth Rao', 'Tara D’Souza']],
    [rohit, ['Yash Agarwal', 'Zoya Mirza', 'Aman Verma']],
  ];
  for (const [mgr, names] of teams) for (const n of names) addPerson(n, 'EMPLOYEE', mgr.department, mgr.clerkId);
  await User.insertMany(users);
  const nameOf = (id: string) => (id === meera.clerkId ? meera.name : id === admin.clerkId ? admin.name : people.find((p) => p.clerkId === id)?.name ?? '');
  const roleOf = (id: string) => (id === admin.clerkId ? 'ADMIN' : id === meera.clerkId || people.some((p) => p.clerkId === id && p.role === 'MANAGER') ? 'MANAGER' : 'EMPLOYEE');

  // ── Leave ───────────────────────────────────────────────────────────────────
  const today = orgToday();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 60>>stream\nBT /F1 14 Tf 20 60 Td (Medical certificate - sample) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
  const REASONS: Record<string, string[]> = {
    ANNUAL: ['Family wedding in Mysuru', 'Trip to Coorg with family', 'Visiting parents in Kochi', 'Goa holiday', 'Sister’s engagement', 'Diwali at home in Jaipur'],
    SICK: ['Viral fever', 'Migraine', 'Dental surgery recovery', 'Food poisoning'],
    CASUAL: ['Passport appointment', 'House shifting', 'Bank work', 'Parent-teacher meeting', 'Car service and RTO visit'],
    BEREAVEMENT: ['Grandmother passed away'],
    PET: ['Adopted a puppy'],
  };
  const COMMENTS = { ok: ['Enjoy!', 'Approved, have a good break.', 'Take care, get well soon.', 'Approved. Please hand over to the team.', ''], no: ['Quarter-end close that week, can you move it by a week?', 'Release freeze, please pick other dates.', 'Two others are already off then.'] };

  type Plan = { emp: { clerkId: string; name: string; email: string; managerId: string; department: string }; type: string; from: Date; to: Date; status: string; doc?: boolean; escalated?: boolean; info?: string; reply?: string; daysAgo?: number };
  const plans: Plan[] = [];
  const workerPool = [...people.filter((p) => p.role === 'EMPLOYEE'), ...[karan, fatima, rohit]];
  const holidays = await holidayMap(addDays(today, -400), addDays(today, 60));
  const weekday = (d: Date) => { while (isWeekend(d) || holidays.has(formatDay(d))) d = addDays(d, 1); return d; };

  // History: Jan–Oct, 2–3 past leaves each
  for (const p of workerPool) {
    const n = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i++) {
      const type = pick(['ANNUAL', 'ANNUAL', 'CASUAL', 'CASUAL', 'SICK', 'SICK']);
      const from = weekday(addDays(today, -Math.floor(20 + rand() * 280)));
      const len = type === 'ANNUAL' ? Math.floor(rand() * 3) : 0;
      const roll = rand();
      plans.push({ emp: p, type, from, to: addDays(from, len), status: roll < 0.8 ? 'APPROVED' : roll < 0.9 ? 'REJECTED' : 'CANCELLED' });
    }
  }
  // One long annual leave in the past for Priya (went through HOD)
  plans.push({ emp: people.find((p) => p.name === 'Priya Nair')!, type: 'ANNUAL', from: weekday(addDays(today, -60)), to: addDays(weekday(addDays(today, -60)), 6), status: 'APPROVED', doc: true });
  plans.push({ emp: people.find((p) => p.name === 'Pooja Hegde')!, type: 'BEREAVEMENT', from: weekday(addDays(today, -95)), to: addDays(weekday(addDays(today, -95)), 2), status: 'APPROVED' });
  plans.push({ emp: people.find((p) => p.name === 'Yash Agarwal')!, type: 'PET', from: weekday(addDays(today, -40)), to: weekday(addDays(today, -40)), status: 'APPROVED' });
  // On leave today
  plans.push({ emp: people.find((p) => p.name === 'Rahul Gupta')!, type: 'SICK', from: addDays(today, -1), to: today, status: 'APPROVED', daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === 'Isha Patel')!, type: 'ANNUAL', from: addDays(today, -2), to: addDays(today, 3), status: 'APPROVED', doc: true, daysAgo: 12 });
  // Upcoming approved (next week)
  plans.push({ emp: people.find((p) => p.name === 'Nikhil Joshi')!, type: 'CASUAL', from: weekday(addDays(today, 4)), to: weekday(addDays(today, 4)), status: 'APPROVED', daysAgo: 3 });
  plans.push({ emp: people.find((p) => p.name === 'Zoya Mirza')!, type: 'ANNUAL', from: weekday(addDays(today, 5)), to: addDays(weekday(addDays(today, 5)), 1), status: 'APPROVED', daysAgo: 5 });
  // Waiting for Meera (demo manager)
  plans.push({ emp: people.find((p) => p.name === 'Sneha Reddy')!, type: 'ANNUAL', from: weekday(addDays(today, 17)), to: addDays(weekday(addDays(today, 17)), 4), status: 'PENDING_MANAGER', doc: true, daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === 'Vikram Das')!, type: 'CASUAL', from: weekday(addDays(today, 6)), to: weekday(addDays(today, 6)), status: 'PENDING_MANAGER', daysAgo: 0 });
  plans.push({ emp: people.find((p) => p.name === 'Ananya Iyer')!, type: 'SICK', from: weekday(addDays(today, 10)), to: weekday(addDays(today, 10)), status: 'PENDING_MANAGER', daysAgo: 0 });
  // Info requested by Meera
  plans.push({ emp: people.find((p) => p.name === 'Priya Nair')!, type: 'ANNUAL', from: weekday(addDays(today, 24)), to: addDays(weekday(addDays(today, 24)), 1), status: 'INFO_REQUESTED', info: 'Who is covering the sprint demo that Friday?', daysAgo: 2 });
  // Waiting for Aditi (demo admin) at HOD stage
  plans.push({ emp: people.find((p) => p.name === 'Kabir Singh')!, type: 'ANNUAL', from: weekday(addDays(today, 14)), to: addDays(weekday(addDays(today, 14)), 4), status: 'PENDING_HOD', doc: true, daysAgo: 2 });
  plans.push({ emp: people.find((p) => p.name === 'Siddharth Rao')!, type: 'ANNUAL', from: weekday(addDays(today, 31)), to: addDays(weekday(addDays(today, 31)), 6), status: 'PENDING_HOD', doc: true, daysAgo: 3 });
  // Other managers' queues
  plans.push({ emp: people.find((p) => p.name === 'Divya Menon')!, type: 'CASUAL', from: weekday(addDays(today, 8)), to: weekday(addDays(today, 8)), status: 'PENDING_MANAGER', daysAgo: 1 });
  plans.push({ emp: people.find((p) => p.name === 'Aman Verma')!, type: 'SICK', from: weekday(addDays(today, -3)), to: weekday(addDays(today, -3)), status: 'PENDING_MANAGER', daysAgo: 2 });
  // Late with Karan, so it was escalated to Aditi, who may override
  plans.push({ emp: people.find((p) => p.name === 'Rohan Kulkarni')!, type: 'ANNUAL', from: weekday(addDays(today, 12)), to: weekday(addDays(today, 12)), status: 'PENDING_MANAGER', escalated: true, daysAgo: 7 });
  // Demo employee Arjun: one request in progress, light history, most future dates free
  const arjun = { clerkId: demo.employee.clerkId, name: demo.employee.name, email: demo.employee.email, managerId: meera.clerkId, department: 'Engineering' };
  plans.push({ emp: arjun, type: 'CASUAL', from: weekday(addDays(today, -45)), to: weekday(addDays(today, -45)), status: 'APPROVED' });
  plans.push({ emp: arjun, type: 'ANNUAL', from: weekday(addDays(today, 38)), to: weekday(addDays(today, 38)), status: 'PENDING_MANAGER', daysAgo: 1 });
  plans.push({ emp: arjun, type: 'SICK', from: weekday(addDays(today, -120)), to: weekday(addDays(today, -120)), status: 'APPROVED' });

  const requests: Record<string, unknown>[] = [];
  const documents: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  for (const p of plans) {
    // Two random history entries for one person may land on the same days; keep the first.
    if (plans.slice(0, plans.indexOf(p)).some((o) => o.emp.clerkId === p.emp.clerkId && o.from <= p.to && o.to >= p.from)) continue;
    const mgrId = p.emp.managerId;
    const isManager = mgrId === admin.clerkId;
    const cal = calendarDays(p.from, p.to);
    const days = breakdown(p.from, p.to, holidays);
    const work = days.working;
    if (!work) continue;
    const longLeave = cal > 3;
    const requiresHod = longLeave && !isManager;
    const submittedAt = new Date(Math.min(addDays(p.from, -(3 + Math.floor(rand() * 10))).getTime(), addDays(today, -(p.daysAgo ?? 0)).getTime()) + 10 * 3600_000 + Math.floor(rand() * 6) * 3600_000);
    const reason = pick(REASONS[p.type] ?? ['Personal']);
    const _id = new mongoose.Types.ObjectId();
    const docIds: mongoose.Types.ObjectId[] = [];
    if (p.doc || longLeave) {
      const docId = new mongoose.Types.ObjectId();
      documents.push({ _id: docId, ownerId: p.emp.clerkId, requestId: _id, filename: p.type === 'SICK' ? 'medical-certificate.pdf' : 'travel-itinerary.pdf', mimeType: 'application/pdf', size: pdf.length, data: pdf });
      docIds.push(docId);
    }
    const stage = p.status === 'PENDING_HOD' || (p.status === 'APPROVED' && requiresHod) ? 'HOD' : 'MANAGER';
    let t = Math.min(submittedAt.getTime(), Date.now() - 120_000);
    const step = () => (t = Math.min(Date.now() - 60_000, t + (1 + Math.floor(rand() * 20)) * 3600_000));
    const log = (actorId: string, action: string, from: string | null, to: string | null, comment = '') =>
      audits.push({ requestId: _id, actorId, actorName: nameOf(actorId) || p.emp.name, actorRole: actorId === p.emp.clerkId ? (isManager ? 'MANAGER' : 'EMPLOYEE') : roleOf(actorId), action, fromStatus: from, toStatus: to, comment, meta: {}, at: new Date(t) });
    log(p.emp.clerkId, 'SUBMITTED', null, 'PENDING_MANAGER', reason);
    let lastComment = '';
    if (p.status === 'INFO_REQUESTED') { step(); log(mgrId, 'INFO_REQUESTED', 'PENDING_MANAGER', 'INFO_REQUESTED', p.info); lastComment = p.info ?? ''; }
    if (['APPROVED', 'PENDING_HOD', 'REJECTED', 'CANCELLED'].includes(p.status)) {
      if (p.status === 'REJECTED') { step(); lastComment = pick(COMMENTS.no); log(mgrId, 'REJECTED', 'PENDING_MANAGER', 'REJECTED', lastComment); }
      else if (p.status === 'CANCELLED') { step(); log(p.emp.clerkId, 'CANCELLED', 'PENDING_MANAGER', 'CANCELLED'); }
      else if (requiresHod) {
        step(); log(mgrId, 'APPROVED_BY_MANAGER', 'PENDING_MANAGER', 'PENDING_HOD', 'Fine from my side.');
        if (p.status === 'APPROVED') { step(); lastComment = pick(COMMENTS.ok); log(admin.clerkId, 'APPROVED', 'PENDING_HOD', 'APPROVED', lastComment); }
      } else { step(); lastComment = pick(COMMENTS.ok); log(mgrId, 'APPROVED', 'PENDING_MANAGER', 'APPROVED', lastComment); }
    }
    if (p.escalated) { t = Date.now() - 6 * 3600_000; audits.push({ requestId: _id, actorId: 'system', actorName: 'Vista', actorRole: 'SYSTEM', action: 'ESCALATED', fromStatus: p.status, toStatus: p.status, comment: '', meta: {}, at: new Date(t) }); }
    requests.push({
      _id, employeeId: p.emp.clerkId, employeeName: p.emp.name, employeeEmail: p.emp.email, department: p.emp.department,
      managerId: mgrId, hodId: admin.clerkId, leaveType: p.type, fromDate: p.from, toDate: p.to, calendarDays: cal, workingDays: work,
      reason, documentIds: docIds, requiresHod, status: p.status, stage, lastComment, version: 1,
      yearSplit: days.byYear, holidays: days.holidays, stageSince: p.escalated ? submittedAt : new Date(t), escalatedAt: p.escalated ? new Date(t) : null, lastReminderAt: null,
      createdAt: submittedAt, updatedAt: new Date(t),
    });
  }
  await Promise.all([LeaveRequest.insertMany(requests), LeaveDocument.insertMany(documents), AuditLog.insertMany(audits)]);

  // Comp-off for working last weekend, so the balance ledger has something to explain.
  await BalanceAdjustment.insertMany([arjun, people.find((p) => p.name === 'Kabir Singh')!].map((p) => ({ userId: p.clerkId, leaveType: 'COMPOFF', year: today.getUTCFullYear(), days: 1, kind: 'COMP_OFF', reason: 'Worked on the release weekend', byId: admin.clerkId, byName: admin.name })));

  // ── Notification centre ─────────────────────────────────────────────────────
  // Emails are only ever shown as previews: every seeded address is a demo address.
  for (const r of await LeaveRequest.find({ status: { $in: ['PENDING_MANAGER', 'PENDING_HOD'] }, employeeId: { $in: [...people.map((p) => p.clerkId), arjun.clerkId] } }).lean() as unknown as LeaveRequestDoc[]) {
    if (r.escalatedAt) await notify.escalated(r);
    else if (r.status === 'PENDING_HOD') await notify.leaveDecided(r, nameOf(r.managerId), '');
    else await notify.leaveSubmitted(r);
  }
  return { people: people.length + demoUsers.length, requests: requests.length, audit: audits.length };
}
