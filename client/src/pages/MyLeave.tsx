import { Link } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { OPEN, plural, shortDay, waited } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters, usePanel } from '../lib/nav';
import type { Balance, LeaveRequest, LeaveTypes, Me } from '../lib/types';
import { DatesLink, EmptyState, Load, PageHeader, PersonLink, StatusBadge, Tabs } from '../components/ui';

/** The next public holidays, each opening its day. */
export function HolidayList({ holidays }: { holidays: Me['holidays'] }) {
  const { open } = usePanel();
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between"><h3>Next holidays</h3><Link to="/holidays" className="text-small font-semibold text-brand hover:underline">All</Link></div>
      {holidays.length === 0 ? <p className="text-small text-muted">None in the next six months.</p> : (
        <ul className="space-y-2 text-small">{holidays.map((h) => <li key={h.date} className="flex justify-between gap-3"><button className="link" onClick={() => open(`day:${h.date}`)}>{h.name}</button><span className="text-muted">{shortDay(h.date)}</span></li>)}</ul>
      )}
    </section>
  );
}

function BalanceCard({ b, year }: { b: Balance; year: number }) {
  const { open } = usePanel();
  const total = b.total ?? 0;
  const pct = total ? Math.min(100, ((b.used + b.pending) / total) * 100) : 0;
  return (
    <button type="button" onClick={() => open(`ledger:${b.code}:${year}`)} aria-label={`${b.label}: ${b.available} days left. See how this is calculated`} className="card p-5 text-left transition hover:border-brand/40">
      <span className="text-small font-semibold text-muted">{b.label}</span>
      <span className="mt-2 flex items-baseline gap-1.5"><span className="font-display text-[2.75rem] leading-none">{b.available}</span><span className="text-small text-muted">of {plural(total, 'day')} left</span></span>
      <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-brand-tint"><span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></span>
      <span className="mt-2 block text-tiny text-muted">{b.used} used{b.pending ? ` · ${b.pending} reserved` : ''}</span>
    </button>
  );
}

export function MyLeave() {
  const { me, typeLabel } = useMe();
  const query = useQuery<LeaveRequest[]>('/leaves/mine');
  const rules = useQuery<LeaveTypes>('/leave-types');
  const { values, set } = useFilters({ show: 'all' });
  const main = me.balances.filter((b) => ['ANNUAL', 'SICK', 'CASUAL'].includes(b.code));
  const rest = me.balances.filter((b) => !main.includes(b) && b.quota !== null && (b.total || b.used));

  return (
    <>
      <PageHeader title="My leave" action={<Link to="/apply" className="btn-accent">Apply for leave</Link>} />
      <section aria-label="Balances" className="mb-3 grid gap-3 sm:grid-cols-3">{main.map((b) => <BalanceCard key={b.code} b={b} year={me.year} />)}</section>
      {rest.length > 0 && <Others rest={rest} year={me.year} />}

      <div className="grid gap-6 lg:grid-cols-[1.7fr_1fr]">
        <section>
          <Load query={query}>
            {(all) => {
              const open = all.filter((r) => OPEN.includes(r.status));
              const shown = values.show === 'open' ? open : values.show === 'approved' ? all.filter((r) => r.status === 'APPROVED') : all;
              const asked = all.filter((r) => r.status === 'INFO_REQUESTED');
              return (
                <>
                  {asked.map((r) => <Link key={r._id} to={`/leaves/${r._id}`} className="mb-4 block rounded-card border border-info/25 bg-info-tint p-4 text-small font-medium text-info hover:border-info">An approver asked a question about your leave on {shortDay(r.fromDate)}. Answer it to keep things moving.</Link>)}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <h3>Requests</h3>
                    {all.length > 0 && <Tabs label="Show" value={values.show} onChange={(show) => set({ show })} tabs={[['all', `All (${all.length})`], ['open', `Waiting (${open.length})`], ['approved', 'Approved']]} />}
                  </div>
                  {shown.length === 0 ? (
                    <EmptyState title={all.length ? 'Nothing here' : 'No leave yet'} body={all.length ? 'No request matches this view.' : 'When you apply, your requests and where they are will show up here.'} action={!all.length && <Link to="/apply" className="btn-primary">Apply for leave</Link>} />
                  ) : (
                    <ul className="space-y-3">
                      {shown.map((r) => (
                        <li key={r._id} className="card relative flex flex-wrap items-center gap-x-6 gap-y-2 p-4 transition hover:border-brand/40 sm:p-5">
                          <div className="min-w-48 flex-1">
                            <Link to={`/leaves/${r._id}`} className="font-semibold after:absolute after:inset-0 after:rounded-card">{typeLabel(r.leaveType)}</Link>
                            <p className="text-small text-muted"><DatesLink from={r.fromDate} to={r.toDate} /> · {r.halfDay ? 'half a day' : plural(r.workingDays, 'working day')}</p>
                            {r.progress.next && r.status !== 'INFO_REQUESTED' && <p className="mt-1 text-tiny text-muted">With <PersonLink id={r.progress.next.id} name={r.progress.next.name} /> {waited(r.progress.daysWaiting)}{r.progress.expectedBy ? `, decision ${r.progress.sla === 'LATE' ? 'was due' : 'expected'} by ${shortDay(r.progress.expectedBy)}` : ''}</p>}
                          </div>
                          <StatusBadge status={r.status} short requestId={r._id} />
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              );
            }}
          </Load>
        </section>
        <aside className="space-y-6">
          <HolidayList holidays={me.holidays} />
          <section className="card p-5 sm:p-6"><h3 className="mb-2">Plan a long weekend</h3><p className="mb-3 text-small text-muted">See which days around holidays give you the longest break.</p><Link to="/calendar#planner" className="btn-ghost">Show ideas</Link></section>
          {rules.data && <details className="card p-5 text-small sm:p-6"><summary className="cursor-pointer font-semibold">The leave policy in plain words</summary><ul className="mt-3 list-disc space-y-2 pl-4 text-muted">{rules.data.policyInWords.map((w) => <li key={w}>{w}</li>)}</ul></details>}
        </aside>
      </div>
    </>
  );
}

function Others({ rest, year }: { rest: Balance[]; year: number }) {
  const { open } = usePanel();
  return <p className="mb-8 flex flex-wrap gap-x-5 gap-y-1 text-small text-muted">{rest.map((b) => <span key={b.code}><button className="link" onClick={() => open(`ledger:${b.code}:${year}`)}>{b.label}</button> <span className="data">{b.available}</span></span>)}</p>;
}
