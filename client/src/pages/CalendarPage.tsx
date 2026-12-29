import { Link } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { addMonths, fmtMonth, fmtRange, longDay, plural, shortDay, todayIso, weekdayIndex } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters, usePanel } from '../lib/nav';
import type { CalendarDay, TeamCalendar } from '../lib/types';
import { EmptyState, Icon, Load, PageHeader, PersonLink, Select, Skeleton } from '../components/ui';

const HEAT = { LOW: 'bg-success-tint text-success', MEDIUM: 'bg-warning-tint text-warning', HIGH: 'bg-danger-tint text-danger' };
const describe = (d: CalendarDay) => [longDay(d.date), d.holiday ?? (d.weekend ? 'weekend' : d.off ? `${d.off} off` : 'nobody off'), d.blackout && `no planned leave: ${d.blackout}`, ...d.short.map((s) => `${s.name}: ${s.present} in, needs ${s.need}`)].filter(Boolean).join(', ');

/** On a phone the month is wider than the screen, so start at today instead of the 1st. */
function showToday(box: HTMLDivElement | null) {
  const today = box?.querySelector<HTMLElement>('[data-today]');
  if (box && today && !box.scrollLeft) box.scrollLeft = today.offsetLeft - box.clientWidth / 2;
}

export function CalendarPage() {
  const { me, can } = useMe();
  const { open } = usePanel();
  const now = todayIso().slice(0, 7);
  const { values: v, set, query } = useFilters({ month: now, department: '', location: '' });
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(v.month) ? v.month : now;
  const cal = useQuery<TeamCalendar>(`/calendar?${v.month === month ? query : `month=${now}`}`, { keep: true });
  const all = can('people.manage');
  return (
    <>
      <PageHeader title="Team calendar" note={all ? 'Everyone in the organisation' : me.role === 'MANAGER' ? 'You and the people who report to you' : 'You and your team'} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1 rounded-control border border-line bg-surface p-1">
          <button className="rounded-control p-2 hover:bg-brand-tint" aria-label="Previous month" onClick={() => set({ month: addMonths(month, -1) })}><Icon name="left" /></button>
          <span className="min-w-40 text-center text-small font-semibold" aria-live="polite">{fmtMonth(month)}</span>
          <button className="rounded-control p-2 hover:bg-brand-tint" aria-label="Next month" onClick={() => set({ month: addMonths(month, 1) })}><Icon name="right" /></button>
        </div>
        {month !== now && <button className="btn-ghost" onClick={() => set({ month: now })}>This month</button>}
        {all && cal.data && <><Select label="Department" value={v.department} onValue={(department) => set({ department })} options={[['', 'All'], ...cal.data.departments.map((d) => [d, d] as [string, string])]} /><Select label="Location" value={v.location} onValue={(location) => set({ location })} options={[['', 'All'], ...cal.data.locations.map((d) => [d, d] as [string, string])]} /></>}
      </div>
      <Load query={cal} skeleton={<Skeleton blocks={['h-[28rem]']} />}>
        {(c) => {
          const risky = c.days.filter((d) => d.short.length);
          return (
            <>
              {risky.length > 0 && <div className="mb-4 rounded-card border border-danger/25 bg-danger-tint p-4 text-small"><p className="font-semibold text-danger">Too few people on {plural(risky.length, 'day')}</p><ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{risky.map((d) => <li key={d.date}><button className="link" onClick={() => open(`day:${d.date}`)}>{shortDay(d.date)}</button> <span className="text-muted">{d.short.map((s) => `${s.name} ${s.present} of ${s.need}`).join(', ')}</span></li>)}</ul></div>}
              {c.people.length === 0 ? <EmptyState title="Nobody to show" body="Try another department or location." /> : (
                <div className="card relative overflow-auto" ref={showToday} aria-busy={cal.loading} tabIndex={0} role="region" aria-label={`Leave in ${fmtMonth(c.month)}`}>
                  <table className="border-separate border-spacing-0 text-tiny">
                    <thead>
                      <tr>
                        <th scope="col" className="sticky left-0 z-10 min-w-36 border-b border-r border-line bg-surface px-3 text-left text-small font-semibold">People off</th>
                        {c.days.map((d) => (
                          <th key={d.date} scope="col" data-today={d.date === todayIso() || undefined} className="border-b border-line p-0.5 font-normal">
                            <button type="button" title={describe(d)} aria-label={describe(d)} onClick={() => open(`day:${d.date}`)} className={`flex w-6.5 flex-col items-center rounded-md py-1 transition hover:ring-2 hover:ring-brand/40 ${d.level && d.off ? HEAT[d.level] : d.level ? '' : 'bg-canvas text-muted'} ${d.date === todayIso() ? 'ring-2 ring-brand' : ''}`}>
                              <span className="text-[0.625rem]">{'MTWTFSS'[weekdayIndex(d.date)]}</span><span className="data font-semibold">{Number(d.date.slice(8))}</span>
                              <span className="h-3.5 leading-3.5">{d.holiday ? 'H' : d.blackout ? '×' : d.off || ''}</span>
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {c.people.map((p) => (
                        <tr key={p.id}>
                          <th scope="row" className="sticky left-0 z-10 border-b border-r border-line bg-surface px-3 py-1.5 text-left text-small font-normal"><PersonLink id={p.id} name={p.name} className="whitespace-nowrap" /></th>
                          {c.days.map((d) => {
                            const l = p.leaves.find((x) => x.from <= d.date && x.to >= d.date);
                            const off = d.weekend || !!d.holiday;
                            return <td key={d.date} className={`h-8 border-b border-line p-0.5 ${off ? 'bg-canvas' : ''}`}>{l && !off && <span title={`${p.name}, ${fmtRange(l.from, l.to)}`} className={`block h-5 rounded ${l.halfDay ? (l.halfDay === 'FIRST' ? 'mr-auto w-1/2' : 'ml-auto w-1/2') : ''} ${l.approved ? 'bg-brand' : 'border-2 border-dashed border-brand/50'}`}><span className="sr-only">{l.approved ? 'Off' : 'Asked for leave'}</span></span>}</td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-tiny text-muted">
                <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-brand" />Off</li><li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border-2 border-dashed border-brand/50" />Not decided yet</li>
                <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-success-tint" />Up to a quarter off</li><li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-warning-tint" />Up to half off</li><li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-danger-tint" />Too many off</li>
                <li>H = holiday</li><li>× = no planned leave</li>
              </ul>
            </>
          );
        }}
      </Load>
      {can('leave.apply') && <Planner />}
    </>
  );
}

interface Plan { holiday: string; date: string; from: string; to: string; daysOff: number; leaveDays: number; apply: { from: string; to: string } | null; teamOff: number }
function Planner() {
  const { me } = useMe();
  const plans = useQuery<Plan[]>('/planner');
  const left = me.balances.find((b) => b.code === 'ANNUAL')?.available ?? 0;
  return (
    <section id="planner" className="mt-10" ref={(el) => { if (el && window.location.hash === '#planner' && plans.data) el.scrollIntoView(); }}>
      <h2>Plan a long weekend</h2>
      <p className="mb-4 mt-1 text-small text-muted">The longest breaks around holidays for the fewest leave days. You have {plural(left, 'day')} of earned leave.</p>
      <Load query={plans} skeleton={<Skeleton blocks={['h-40', 'h-40', 'h-40']} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" />}>
        {(list) => (list.length === 0 ? <p className="text-small text-muted">No ideas right now: the holidays ahead fall on weekends, or you already have leave around them.</p> : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((p) => (
              <li key={p.from} className="card flex flex-col gap-2 p-5 text-small">
                <p className="font-semibold">{p.holiday}</p>
                <p><span className="font-display text-[2rem] leading-none">{p.daysOff}</span> days off for {p.leaveDays ? plural(p.leaveDays, 'leave day') : 'no leave at all'}</p>
                <p className="text-muted">{fmtRange(p.from, p.to)}</p>
                <p className={p.teamOff ? 'text-warning' : 'text-success'}>{p.teamOff ? `${plural(p.teamOff, 'colleague is', 'colleagues are')} off then too` : 'Nobody else in your team is off'}</p>
                {p.apply && (p.leaveDays <= left ? <Link className="btn-ghost mt-auto" to={`/apply?from=${p.apply.from}&to=${p.apply.to}`}>Apply for {fmtRange(p.apply.from, p.apply.to)}</Link> : <p className="mt-auto text-tiny text-muted">You need {p.leaveDays} and have {left} left.</p>)}
              </li>
            ))}
          </ul>
        ))}
      </Load>
    </section>
  );
}
