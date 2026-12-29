import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { shortDay } from '../lib/format';
import { useMe } from '../lib/me';
import { usePanel } from '../lib/nav';
import type { DayName, Queue, Status } from '../lib/types';
import { Avatar, DatesLink, Load, PageHeader, PersonLink, RoleTag, Skeleton, StatusBadge } from '../components/ui';
import { HolidayList } from './MyLeave';

interface Stats {
  scope: 'team' | 'organisation'; headcount: number; onLeaveToday: number; pending: number; approvedThisMonth: number;
  today: string; yearStart: string; monthStart: string; monthEnd: string; holidays: DayName[];
  byType: { code: string; label: string; days: number; requests: number }[];
  byStatus: Partial<Record<Status, number>>;
  roster: { id: string; name: string; role: string; department: string; status: 'ON_LEAVE' | 'WORKING'; leaveType: string | null; backOn: string | null }[];
  approvers: { id: string; name: string; role: string; approved: number; rejected: number; askedInfo: number; approvalRate: number | null; avgResponseHours: number | null }[];
  upcoming: { _id: string; employeeId: string; employeeName: string; fromDate: string; toDate: string; status: Status; canOpen: boolean }[];
}

const STATUSES: { key: Status; label: string; color: string }[] = [
  { key: 'APPROVED', label: 'Approved', color: 'bg-success' }, { key: 'PENDING_MANAGER', label: 'With manager', color: 'bg-warning' }, { key: 'PENDING_HOD', label: 'With HOD', color: 'bg-brand' },
  { key: 'INFO_REQUESTED', label: 'Info needed', color: 'bg-info' }, { key: 'REJECTED', label: 'Rejected', color: 'bg-danger' }, { key: 'CANCELLED', label: 'Cancelled', color: 'bg-muted' }, { key: 'EXPIRED', label: 'Expired', color: 'bg-line' },
];
const response = (h: number | null) => (h === null ? 'No data' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);

/** Who is out, what is waiting, and where leave goes. Every number opens the list behind it. */
export function Dashboard() {
  const query = useQuery<Stats>('/stats');
  return <><PageHeader title="Dashboard" note={query.data ? (query.data.scope === 'team' ? 'Your team' : 'The whole organisation') : 'Loading…'} /><Load query={query} skeleton={<Skeleton blocks={['h-32', 'h-32', 'h-32', 'h-32', 'h-96 col-span-2 lg:col-span-4']} className="grid grid-cols-2 gap-3 lg:grid-cols-4" />}>{(s) => <Content s={s} />}</Load></>;
}

function Content({ s }: { s: Stats }) {
  const { can, typeLabel } = useMe();
  const { open } = usePanel();
  const queue = useQuery<Queue>('/approvals?scope=pending&page=1');
  const mine = queue.data?.waiting ?? 0;
  const max = Math.max(1, ...s.byType.map((t) => t.days));
  const total = STATUSES.reduce((n, x) => n + (s.byStatus[x.key] ?? 0), 0);
  const away = s.roster.filter((r) => r.status === 'ON_LEAVE');
  const types = s.byType.filter((t) => t.days);

  return (
    <>
      {mine > 0 && <Link to="/approvals" className="mb-5 flex items-center justify-between gap-3 rounded-card bg-brand px-5 py-4 font-semibold text-white transition hover:bg-brand-dark"><span>{mine === 1 ? '1 request needs' : `${mine} requests need`} your decision</span><span className="text-small">Open approvals</span></Link>}
      <section aria-label="Today" className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="People" value={s.headcount} note="See everyone" to={can('people.manage') ? '/people' : '/team'} />
        <Stat label="On leave today" value={s.onLeaveToday} note="See who and until when" onClick={() => open(`day:${s.today}`)} />
        <Stat label="Waiting for a decision" value={s.pending} note="See where they are" to="/requests?status=OPEN" accent={s.pending > 0} />
        <Stat label="Approved for this month" value={s.approvedThisMonth} note="See the requests" to={`/requests?status=APPROVED&from=${s.monthStart}&to=${s.monthEnd}`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-6">
          <section className="card p-5 sm:p-6">
            <h3>Leave taken this year</h3><p className="mb-4 text-tiny text-muted">Approved working days by type</p>
            {types.length === 0 ? <p className="text-small text-muted">Nothing approved yet this year.</p> : (
              <ul>
                {types.map((t) => (
                  <li key={t.code}><Link to={`/requests?status=APPROVED&type=${t.code}&from=${s.yearStart}`} className="grid grid-cols-[8.5rem_1fr_3rem] items-center gap-3 rounded-control px-2 py-1.5 text-small transition hover:bg-brand-tint">
                    <span className="truncate">{t.label}</span><span className="h-2.5 overflow-hidden rounded-full bg-brand-tint"><span className="block h-full rounded-full bg-brand" style={{ width: `${(t.days / max) * 100}%` }} /></span><span className="data text-right font-semibold">{t.days}</span>
                  </Link></li>
                ))}
              </ul>
            )}
            <h3 className="mt-7">Requests by status</h3><p className="mb-3 text-tiny text-muted">{total} this year</p>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-line" aria-hidden>{STATUSES.map((x) => (s.byStatus[x.key] ? <span key={x.key} className={x.color} style={{ width: `${(s.byStatus[x.key]! / Math.max(1, total)) * 100}%` }} /> : null))}</div>
            <ul className="mt-3 flex flex-wrap gap-1 text-tiny">
              {STATUSES.filter((x) => s.byStatus[x.key]).map((x) => <li key={x.key}><Link to={`/requests?status=${x.key}&from=${s.yearStart}`} className="flex items-center gap-1.5 rounded-control px-2 py-1 text-muted transition hover:bg-brand-tint hover:text-ink"><span className={`size-2 rounded-sm ${x.color}`} />{x.label} <span className="data font-semibold text-ink">{s.byStatus[x.key]}</span></Link></li>)}
            </ul>
          </section>
          <section className="card p-5 sm:p-6">
            <div className="mb-3 flex items-baseline justify-between"><h3>Next 7 days</h3><Link to="/calendar" className="text-small font-semibold text-brand hover:underline">Calendar</Link></div>
            {s.upcoming.length === 0 ? <p className="text-small text-muted">No leave starts this week.</p> : (
              <ul className="divide-y divide-line">{s.upcoming.map((u) => <li key={u._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-small"><PersonLink id={u.employeeId} name={u.employeeName} className="min-w-36" /><DatesLink from={u.fromDate} to={u.toDate} /><StatusBadge status={u.status} short requestId={u.canOpen ? u._id : undefined} /></li>)}</ul>
            )}
          </section>
        </div>
        <div className="space-y-6">
          <section className="card p-5 sm:p-6">
            <h3 className="mb-3">Out today</h3>
            {away.length === 0 ? <p className="text-small text-success">Everyone is in.</p> : (
              <ul className="space-y-3">{away.map((p) => <li key={p.id} className="flex items-center gap-3 text-small"><Avatar id={p.id} size={32} /><span className="flex-1"><PersonLink id={p.id} name={p.name} /><span className="block text-tiny text-muted">{typeLabel(p.leaveType)}{p.backOn ? ` · back from ${shortDay(p.backOn)}` : ''}</span></span></li>)}</ul>
            )}
          </section>
          <HolidayList holidays={s.holidays} />
        </div>
      </div>

      {s.approvers.length > 0 && (
        <section className="card mt-6 overflow-x-auto p-5 sm:p-6">
          <h3>Approvers</h3><p className="mb-3 text-tiny text-muted">This year. Response time runs from the request, or the employee’s reply, to the decision.</p>
          <table className="w-full min-w-[560px] text-left text-small">
            <thead className="text-tiny text-muted"><tr className="border-b border-line">{['Approver', 'Approved', 'Rejected', 'Asked a question', 'Usual response'].map((h, i) => <th key={h} scope="col" className={`py-2 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
            <tbody>
              {s.approvers.map((a) => {
                const log = (n: number, action: string) => (n ? <Link className="link" to={`/audit?q=${encodeURIComponent(a.name)}&action=${action}`}>{n}</Link> : 0);
                return (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className="py-2.5"><span className="flex items-center gap-2.5"><Avatar id={a.id} size={28} /><PersonLink id={a.id} name={a.name} /><RoleTag role={a.role} /></span></td>
                    <td className="data text-right"><Link className="link" to={`/audit?q=${encodeURIComponent(a.name)}`}>{a.approved}</Link></td><td className="data text-right">{log(a.rejected, 'REJECTED')}</td><td className="data text-right">{log(a.askedInfo, 'INFO_REQUESTED')}</td><td className="text-right">{response(a.avgResponseHours)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function Stat({ label, value, note, to, onClick, accent }: { label: string; value: number; note: ReactNode; to?: string; onClick?: () => void; accent?: boolean }) {
  const body = <><span className="text-small font-semibold text-muted">{label}</span><span className={`mt-2 block font-display text-[2.75rem] leading-none ${accent ? 'text-accent' : ''}`}>{value}</span><span className="mt-1 block text-tiny font-medium text-brand">{note}</span></>;
  const style = `card block p-5 text-left transition hover:border-brand/40 ${accent ? 'border-accent/40' : ''}`;
  return to ? <Link to={to} className={style}>{body}</Link> : <button type="button" onClick={onClick} className={style}>{body}</button>;
}
