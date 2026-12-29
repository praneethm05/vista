import { useState } from 'react';
import { Link } from 'react-router-dom';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { STATUS_META, addDays, ago, fmtRange, halfDayLabel, plural, todayIso, waited } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters } from '../lib/nav';
import type { Queue, QueueItem, Status } from '../lib/types';
import { Alert, Avatar, Confirm, DatesLink, Drawer, EmptyState, Icon, Input, Load, PageHeader, Pager, PersonLink, Search, Select, Skeleton, StatusBadge, Tabs, toast, Filters } from '../components/ui';
import { SlaChip } from '../components/Panels';

const DEFAULTS = { scope: 'pending', q: '', status: '', type: '', team: '', from: '', to: '', sort: '', page: '1' };

export function Approvals() {
  const api = useApi();
  const { me, typeLabel } = useMe();
  const { values: v, set, clear, active, query } = useFilters(DEFAULTS);
  const list = useQuery<Queue>(`/approvals?${query}`, { keep: true });
  const { busy, error, run } = useAction();
  const [chosen, setChosen] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [away, setAway] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const filters = active.filter((k) => k !== 'scope' && k !== 'sort');
  const simple = list.data?.items.filter((r) => r.quickApprove) ?? [];
  const picked = simple.filter((r) => chosen.includes(r._id));

  const approveAll = () => run('bulk', async () => {
    const { results } = await api<{ results: { ok: boolean; employeeName?: string; message?: string }[] }>('/approvals/bulk-approve', send('POST', { ids: picked.map((r) => r._id) }));
    const ok = results.filter((r) => r.ok).length;
    setSkipped(results.filter((r) => !r.ok).map((r) => `${r.employeeName ?? 'One request'}: ${r.message}`));
    if (ok) toast(`${plural(ok, 'request')} approved.`);
    setChosen([]);
    setConfirming(false);
  });

  return (
    <>
      <PageHeader title="Approvals" note={list.data ? (list.data.waiting ? `${plural(list.data.waiting, 'request')} ${list.data.waiting === 1 ? 'needs' : 'need'} your decision` : 'Nothing needs your decision') : 'Loading…'}
        action={<div className="flex flex-wrap gap-3"><button className="btn-ghost" onClick={() => setAway(true)}>Going away?</button><Tabs label="Which requests" value={v.scope} onChange={(scope) => { setChosen([]); set({ scope, status: '' }); }} tabs={[['pending', 'Needs your decision'], ['all', 'All requests']]} /></div>} />

      <Filters active={filters.length} search={<Search label="Search by name" value={v.q} onValue={(q) => set({ q })} />}>
        {v.scope === 'all' && <Select label="Status" className="min-w-36" value={v.status} onValue={(status) => set({ status })} options={[['', 'Any'], ['OPEN', 'Not decided yet'], ...Object.entries(STATUS_META).map(([k, m]) => [k, m.short] as [string, string])]} />}
        <Select label="Leave type" className="min-w-36" value={v.type} onValue={(type) => set({ type })} options={[['', 'Any'], ...me.balances.map((b) => [b.code, b.label] as [string, string])]} />
        {(list.data?.teams.length ?? 0) > 1 && <Select label="Department" value={v.team} onValue={(team) => set({ team })} options={[['', 'Any'], ...list.data!.teams.map((t) => [t, t] as [string, string])]} />}
        <Input label="Leave from" type="date" value={v.from} onValue={(from) => set({ from })} />
        <Input label="until" type="date" value={v.to} min={v.from} onValue={(to) => set({ to })} />
        <Select label="Order" value={v.sort || (v.scope === 'pending' ? 'urgent' : 'newest')} onValue={(sort) => set({ sort })} options={[['urgent', 'Starts soonest'], ['waiting', 'Waiting longest'], ['newest', 'Newest first'], ['start', 'Starts latest']]} />
        {filters.length > 0 && <button className="btn-ghost" onClick={clear}>Clear filters</button>}
      </Filters>

      {simple.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-success/25 bg-success-tint px-4 py-3 text-small">
          <p className="flex-1"><strong>{plural(simple.length, 'simple request')}</strong> on this page: short, enough balance, nobody else off, no document to read.</p>
          <button className="btn-ghost" onClick={() => setChosen(picked.length === simple.length ? [] : simple.map((r) => r._id))}>{picked.length === simple.length ? 'Clear selection' : 'Select them'}</button>
          <button className="btn-success" disabled={!picked.length || !!busy} onClick={() => setConfirming(true)}>Approve selected{picked.length ? ` (${picked.length})` : ''}</button>
        </div>
      )}
      {skipped.length > 0 && <div className="mb-4"><Alert tone="warning">Not approved, please open these: <ul className="ml-4 list-disc">{skipped.map((s) => <li key={s}>{s}</li>)}</ul></Alert></div>}

      <Load query={list} skeleton={<Skeleton blocks={Array(5).fill('h-24')} />}>
        {(q) => (q.items.length === 0 ? (
          filters.length ? <EmptyState title="No request matches" body="Try fewer filters or a different name." action={<button className="btn-primary" onClick={clear}>Clear filters</button>} />
            : v.scope === 'pending' ? <EmptyState title="You’re all caught up" body="New requests from your team appear here." action={<button className="btn-ghost" onClick={() => set({ scope: 'all' })}>See past requests</button>} />
            : <EmptyState title="No requests yet" body="Requests from your team will show up here." />
        ) : (
          <div aria-busy={list.loading}>
            <ul className="space-y-3">{q.items.map((r) => <Row key={r._id} r={r} label={typeLabel(r.leaveType)} chosen={chosen.includes(r._id)} onChoose={(on) => setChosen(on ? [...chosen, r._id] : chosen.filter((x) => x !== r._id))} />)}</ul>
            <Pager page={q.page} pageSize={q.pageSize} total={q.total} onPage={(p) => { setChosen([]); set({ page: String(p) }); }} />
          </div>
        ))}
      </Load>

      {confirming && (
        <Confirm title={`Approve ${plural(picked.length, 'request')}?`} action="Approve" busy={busy === 'bulk'} onConfirm={approveAll} onClose={() => setConfirming(false)}>
          <ul className="space-y-1">{picked.map((r) => <li key={r._id}><strong className="text-ink">{r.employeeName}</strong>, {typeLabel(r.leaveType).toLowerCase()}, {fmtRange(r.fromDate, r.toDate)}</li>)}</ul>
          <p>Each one is checked again. If anything changed, it is left for you to open.</p>
          {error && <Alert>{error.message}</Alert>}
        </Confirm>
      )}
      {away && <Drawer title="Going away?" onClose={() => setAway(false)}><Delegation /></Drawer>}
    </>
  );
}

function Row({ r, label, chosen, onChoose }: { r: QueueItem; label: string; chosen: boolean; onChoose: (on: boolean) => void }) {
  const { coverage, balanceAfterApproval: after } = r.insights;
  const waiting = r.status === 'PENDING_MANAGER' || r.status === 'PENDING_HOD';
  return (
    <li className={`card relative flex flex-wrap items-center gap-x-5 gap-y-3 p-4 transition hover:border-brand/40 sm:p-5 ${chosen ? 'border-success' : ''}`}>
      {r.quickApprove && <input type="checkbox" className="relative z-10 size-5 accent-success" checked={chosen} onChange={(e) => onChoose(e.target.checked)} aria-label={`Select ${r.employeeName}`} />}
      <Avatar id={r.employeeId} size={40} />
      <div className="min-w-44 flex-[1.4]">
        <p className="font-semibold"><PersonLink id={r.employeeId} name={r.employeeName} /></p>
        <Link to={`/approvals/${r._id}`} className="text-small text-muted after:absolute after:inset-0 after:rounded-card">{label}<span className="sr-only">, open request</span></Link>
        {r.onBehalfOf && <span className="chip ml-2 bg-brand-tint text-brand">For {r.onBehalfOf}</span>}
      </div>
      <div className="min-w-44 flex-1 text-small"><DatesLink from={r.fromDate} to={r.toDate} /><p className="text-tiny text-muted">{r.halfDay ? `Half a day, ${halfDayLabel(r.halfDay)}` : plural(r.workingDays, 'working day')}{r.requiresHod ? ' · two approvals' : ''}</p></div>
      <div className="min-w-40 flex-1 text-tiny text-muted">
        <p>Sent {ago(r.createdAt)}</p>
        {waiting && <p>With {r.myTurn && !r.onBehalfOf ? 'you' : <PersonLink id={r.progress.next!.id} name={r.progress.next!.name} />} {waited(r.progress.daysWaiting)}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {coverage.level !== 'LOW' && r.status !== 'REJECTED' && <span title={coverage.text} className={`chip ${coverage.level === 'HIGH' ? 'bg-danger-tint text-danger' : 'bg-warning-tint text-warning'}`}>{coverage.off} of {coverage.team} off</span>}
        {after !== null && after < 0 && waiting && <span className="chip bg-danger-tint text-danger">Not enough balance</span>}
        {r.documentIds.length > 0 && <span className="chip bg-accent-tint text-accent" title={plural(r.documentIds.length, 'document')}><Icon name="clip" size={12} />{r.documentIds.length}</span>}
        <SlaChip sla={r.progress.sla === 'ON_TRACK' ? null : r.progress.sla} />
        <StatusBadge status={r.status as Status} short requestId={r._id} />
      </div>
    </li>
  );
}

interface DelegationState { current: { toId: string; name: string; from: string; to: string } | null; options: { id: string; name: string; department: string }[]; covering: { id: string; name: string }[] }
function Delegation() {
  const api = useApi();
  const query = useQuery<DelegationState>('/me/delegation');
  const { busy, error, fields, run } = useAction();
  const [form, setForm] = useState({ toId: '', from: todayIso(), to: addDays(todayIso(), 7) });
  return (
    <Load query={query}>
      {(d) => (
        <>
          <p className="text-small text-muted">While you are away, someone else can decide in your place. You keep access too, and the log shows who decided for whom.</p>
          {d.covering.length > 0 && <Alert tone="info">Today you also decide for {d.covering.map((c) => c.name).join(', ')}.</Alert>}
          {d.current ? (
            <div className="space-y-3 rounded-card border border-line p-4">
              <p className="text-small"><PersonLink id={d.current.toId} name={d.current.name} /> decides for you, {fmtRange(d.current.from, d.current.to)}.</p>
              <button className="btn-ghost" disabled={!!busy} onClick={() => run('end', async () => { await api('/me/delegation', send('DELETE')); toast('Only you decide again.'); })}>End this</button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run('save', async () => { await api('/me/delegation', send('PUT', form)); toast('Saved.'); }); }}>
              <Select label="Who decides for you" required value={form.toId} error={fields.toId} onValue={(toId) => setForm({ ...form, toId })} options={[['', 'Choose a person'], ...d.options.map((o) => [o.id, `${o.name} · ${o.department}`] as [string, string])]} />
              <div className="grid grid-cols-2 gap-3"><Input label="First day" type="date" required min={todayIso()} value={form.from} onValue={(from) => setForm({ ...form, from, to: form.to < from ? from : form.to })} /><Input label="Last day" type="date" required min={form.from} value={form.to} error={fields.to} onValue={(to) => setForm({ ...form, to })} /></div>
              <button className="btn-primary" disabled={!form.toId || !!busy}>{busy ? 'Saving…' : 'Hand over approvals'}</button>
            </form>
          )}
          {error && <Alert>{error.message}</Alert>}
        </>
      )}
    </Load>
  );
}
