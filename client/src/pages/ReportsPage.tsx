import { useState } from 'react';
import { Link } from 'react-router-dom';
import { download, send, useAction, useApi, useQuery } from '../lib/api';
import { addMonths, fmtMonth, fmtTime, plural, todayIso } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters } from '../lib/nav';
import { Alert, Confirm, EmptyState, Load, PageHeader, PersonLink, ReadOnlyNote, Select, Skeleton, Tabs, toast } from '../components/ui';

interface Closing { month: string; ended: boolean; closed: { byName: string; at: string; openItems: number } | null; checks: { key: string; title: string; why: string; must: boolean; items: { personId: string; name: string; note: string }[] }[] }
interface Report { rows: { id: string; code: string; name: string; department: string; workingDays: number; paid: number; unpaid: number; payable: number; encashed: number; earnedLeft: number | null }[]; totals: { paid: number; unpaid: number; encashed: number } }

export function ReportsPage() {
  const now = todayIso().slice(0, 7);
  const { values: v, set } = useFilters({ month: addMonths(now, -1), tab: 'closing' });
  const months = Array.from({ length: 13 }, (_, i) => addMonths(now, -i));
  const month = months.includes(v.month) ? v.month : months[1];
  return (
    <>
      <PageHeader title="Month end" action={<Tabs label="Section" value={v.tab} onChange={(tab) => set({ tab })} tabs={[['closing', 'Checklist'], ['payroll', 'Payroll file']]} />} />
      <div className="mb-5 max-w-60"><Select label="Month" value={month} onValue={(m) => set({ month: m })} options={months.map((m) => [m, fmtMonth(m)])} /></div>
      {v.tab === 'payroll' ? <Payroll month={month} /> : <Checklist month={month} />}
    </>
  );
}

const FIX: Record<string, { to: string; label: string }> = {
  undecided: { to: '/requests?status=OPEN', label: 'See waiting requests' }, late: { to: '/requests?status=OPEN', label: 'See waiting requests' }, noteam: { to: '/people?status=noteam', label: 'Give them a manager' }, unpaid: { to: '/reports?tab=payroll', label: 'Open the payroll file' },
};
function Checklist({ month }: { month: string }) {
  const api = useApi();
  const { me } = useMe();
  const query = useQuery<Closing>(`/closing?month=${month}`);
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <Load query={query} skeleton={<Skeleton blocks={Array(6).fill('h-16')} />}>
      {(c) => {
        const blocking = c.checks.filter((x) => x.must && x.items.length);
        const open = c.checks.reduce((n, x) => n + x.items.length, 0);
        return (
          <>
            {c.closed ? <div className="mb-4"><Alert tone="success">{fmtMonth(month)} was signed off by {c.closed.byName}, {fmtTime(c.closed.at)}.</Alert></div> : (
              <div className="card mb-4 flex flex-wrap items-center gap-4 p-5">
                <p className="flex-1 text-small">{!c.ended ? `${fmtMonth(month)} is not over yet. You can already work through the list.` : blocking.length ? `${plural(blocking.length, 'check')} must be finished before you can sign off.` : open ? 'Nothing blocks the sign-off. The rest is good to look at.' : 'Everything is in order.'}</p>
                <button className="btn-primary" disabled={!c.ended || blocking.length > 0 || me.readOnly} onClick={() => setAsking(true)}>Sign off the month</button>
              </div>
            )}
            {me.readOnly && <div className="mb-4"><ReadOnlyNote /></div>}
            <ul className="space-y-3">
              {c.checks.map((x) => {
                const fix = x.key === 'unpaid' ? { ...FIX.unpaid, to: `/reports?tab=payroll&month=${month}` } : FIX[x.key];
                return (
                  <li key={x.key} className="card">
                    <details open={x.must && x.items.length > 0}>
                      <summary className="flex cursor-pointer flex-wrap items-center gap-3 p-4 sm:px-5"><span className={`chip ${!x.items.length ? 'bg-success-tint text-success' : x.must ? 'bg-danger-tint text-danger' : 'bg-warning-tint text-warning'}`}>{x.items.length ? `${x.items.length} to ${x.must ? 'fix' : 'look at'}` : 'Done'}</span><span className="font-semibold">{x.title}</span></summary>
                      <div className="space-y-3 border-t border-line p-4 text-small sm:px-5">
                        <p className="text-muted">{x.why}</p>
                        {x.items.length > 0 && <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2">{x.items.map((i, k) => <li key={k} className="flex justify-between gap-3"><PersonLink id={i.personId} name={i.name} /><span className="text-right text-muted">{i.note}</span></li>)}</ul>}
                        {x.items.length > 0 && fix && <Link className="btn-ghost" to={fix.to}>{fix.label}</Link>}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
            {asking && <Confirm title={`Sign off ${fmtMonth(month)}?`} action="Sign off" busy={!!busy} onClose={() => setAsking(false)} onConfirm={() => run('close', async () => { await api('/closing', send('POST', { month })); setAsking(false); toast('Month signed off.'); })}><p>This records that you checked the month{open ? `, with ${plural(open, 'item')} still open` : ''}. It goes into the audit log and cannot be undone.</p>{error && <Alert>{error.message}</Alert>}</Confirm>}
          </>
        );
      }}
    </Load>
  );
}

function Payroll({ month }: { month: string }) {
  const api = useApi();
  const query = useQuery<Report>(`/reports/month?month=${month}`);
  const { busy, error, run } = useAction();
  return (
    <Load query={query} skeleton={<Skeleton blocks={['h-96']} />}>
      {(r) => (r.rows.length === 0 ? <EmptyState title="Nobody to report" body="There are no people in this month." /> : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-4"><p className="flex-1 text-small text-muted">{r.totals.paid} paid and {r.totals.unpaid} unpaid leave days{r.totals.encashed ? `, ${r.totals.encashed} encashed` : ''}. The kind of leave is left out on purpose: payroll does not need to know who was ill.</p><button className="btn-primary" disabled={!!busy} onClick={() => run('csv', async () => download(await api<Blob>(`/reports/month/export?month=${month}`), `vista-payroll-${month}.csv`))}>{busy ? 'Preparing…' : 'Download for Excel'}</button></div>
          {error && <div className="mb-4"><Alert>{error.message}</Alert></div>}
          <div className="card overflow-x-auto" tabIndex={0} role="region" aria-label="Payroll table">
            <table className="w-full min-w-[720px] text-small">
              <thead className="text-tiny text-muted"><tr className="border-b border-line">{['Person', 'Working days', 'Paid leave', 'Unpaid leave', 'Days to pay', 'Encashed', 'Earned leave left'].map((h, i) => <th key={h} scope="col" className={`px-4 py-3 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
              <tbody>{r.rows.map((p) => <tr key={p.id} className="border-b border-line last:border-0"><td className="px-4 py-2.5"><PersonLink id={p.id} name={p.name} /><span className="block text-tiny text-muted">{p.code} · {p.department}</span></td>{[p.workingDays, p.paid, p.unpaid, p.payable, p.encashed, p.earnedLeft].map((n, i) => <td key={i} className={`data px-4 text-right ${i === 2 && n ? 'font-semibold text-danger' : i === 3 ? 'font-semibold' : ''}`}>{n}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </>
      ))}
    </Load>
  );
}
