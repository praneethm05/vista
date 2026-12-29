import { useState } from 'react';
import { Link } from 'react-router-dom';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { ROLE_LABEL, STATUS_META, daysBetween, fmtDay, fmtRange, halfDayLabel, longDay, plural, shortDay, todayIso, waited } from '../lib/format';
import { useMe } from '../lib/me';
import { usePanel } from '../lib/nav';
import type { Detail, Lead, Ledger, Paged, Person, Profile, TeamCalendar } from '../lib/types';
import { Alert, Avatar, Confirm, CopyButton, DatesLink, Drawer, Icon, Input, Load, PersonLink, RoleTag, Select, StatusBadge, toast } from './ui';
import { Timeline } from './Timeline';

/** The one place that turns ?panel=… into a side panel, on every page. */
export function Panels() {
  const { panel, close } = usePanel();
  if (!panel) return null;
  const [kind, a, b, c] = panel.split(':');
  if (kind === 'person') return <Drawer key={panel} title="Person" onClose={close}><PersonPanel id={a} /></Drawer>;
  if (kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(a)) return <Drawer key={panel} title={shortDay(a)} onClose={close}><DayPanel date={a} /></Drawer>;
  if (kind === 'request') return <Drawer key={panel} title="What happens next" onClose={close}><RequestPanel id={a} /></Drawer>;
  if (kind === 'ledger') return <Drawer key={panel} title="Balance explained" onClose={close}><LedgerPanel code={a} year={Number(b)} person={c} /></Drawer>;
  return null;
}

function PersonPanel({ id }: { id: string }) {
  const { me, can } = useMe();
  const { open } = usePanel();
  const [mode, setMode] = useState<'view' | 'edit' | 'adjust'>('view');
  const query = useQuery<Profile>(`/people/${id}/profile`);
  return (
    <Load query={query}>
      {(p) => (
        <>
          <div className="flex items-center gap-4">
            <Avatar id={p.id} size={60} />
            <div className="min-w-0">
              <p className="text-subtitle font-semibold leading-tight">{p.name}</p>
              <p className="text-small text-muted">{[p.jobTitle, p.department].filter(Boolean).join(' · ')}</p>
              <p className="mt-1"><RoleTag role={p.role} /> {!p.active && <span className="chip bg-line/60 text-muted">Deactivated</span>}</p>
            </div>
          </div>
          {p.offNow ? <Alert tone="warning">Off today{p.upcoming[0] ? `, until ${fmtDay(p.upcoming[0].to)}` : ''}.</Alert> : <Alert tone="success">In today.</Alert>}

          <div className="flex flex-wrap gap-2">
            {p.email.includes('@') && <><a className="btn-ghost px-3 py-1.5" href={`mailto:${p.email}`}><Icon name="mail" size={15} />Email</a><CopyButton text={p.email} label="Copy email" /></>}
            {p.phone && <a className="btn-ghost px-3 py-1.5" href={`tel:${p.phone}`}><Icon name="phone" size={15} />Call</a>}
          </div>
          <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-small">
            <dt className="text-muted">Email</dt><dd className="break-all">{p.email}</dd>
            {p.phone && <><dt className="text-muted">Mobile</dt><dd className="data">{p.phone}</dd></>}
            <dt className="text-muted">Employee ID</dt><dd className="data">{p.employeeCode}</dd>
            {p.location && <><dt className="text-muted">Location</dt><dd>{p.location}</dd></>}
            {p.joinedOn && <><dt className="text-muted">Joined</dt><dd>{fmtRange(p.joinedOn, p.joinedOn)}</dd></>}
            <dt className="text-muted">Reports to</dt><dd>{p.manager ? <PersonLink {...p.manager} /> : 'Nobody'}{p.hod && <>, then <PersonLink {...p.hod} /></>}</dd>
            {p.reports.length > 0 && <><dt className="text-muted">Team</dt><dd className="flex flex-wrap gap-x-3 gap-y-1">{p.reports.map((r) => <PersonLink key={r.id} {...r} />)}</dd></>}
          </dl>

          {p.upcoming.length > 0 && <section><h3 className="mb-2">Coming up</h3><ul className="space-y-1.5 text-small">{p.upcoming.map((u) => <li key={u.from}><DatesLink from={u.from} to={u.to} /></li>)}</ul></section>}

          {p.balances.length > 0 && (
            <section>
              <h3 className="mb-2">Days left</h3>
              <ul className="grid grid-cols-2 gap-2">
                {p.balances.map((b) => (
                  <li key={b.code}><button className="w-full rounded-control border border-line p-3 text-left transition hover:border-brand/40 hover:bg-brand-tint/40" onClick={() => open(`ledger:${b.code}:${me.year}:${p.id}`)}>
                    <span className="block text-tiny text-muted">{b.label}</span><span className="font-display text-[1.6rem] leading-none">{b.available}</span>
                  </button></li>
                ))}
              </ul>
            </section>
          )}
          {p.full && (
            <section>
              <h3 className="mb-2">Recent leave</h3>
              {p.history.length === 0 ? <p className="text-small text-muted">No leave yet.</p> : (
                <ul className="divide-y divide-line text-small">
                  {p.history.map((h) => <li key={h._id} className="flex items-center justify-between gap-3 py-2"><span><span className="block font-medium">{h.label}</span><DatesLink from={h.from} to={h.to} className="text-tiny" /></span><StatusBadge status={h.status} short requestId={h.canOpen ? h._id : undefined} /></li>)}
                </ul>
              )}
            </section>
          )}

          {can('people.manage') && p.canAdjust && p.role !== 'SYSADMIN' && (p.role !== 'ADMIN' || can('people.grantAdmin')) && (
            <section className="space-y-4 border-t border-line pt-5">
              <div className="flex gap-2">
                <button className="btn-ghost" aria-expanded={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? 'view' : 'edit')}>Edit person</button>
                <button className="btn-ghost" aria-expanded={mode === 'adjust'} onClick={() => setMode(mode === 'adjust' ? 'view' : 'adjust')}>Adjust balance</button>
              </div>
              {me.readOnly && mode !== 'view' && <Alert tone="info">Read-only in the shared demo.</Alert>}
              {mode === 'edit' && <EditPerson p={p} done={() => setMode('view')} />}
              {mode === 'adjust' && <AdjustBalance ids={[p.id]} done={() => setMode('view')} />}
            </section>
          )}
        </>
      )}
    </Load>
  );
}

function EditPerson({ p, done }: { p: Profile; done: () => void }) {
  const api = useApi();
  const { me, can } = useMe();
  const { busy, error, fields, run } = useAction();
  const leads = useQuery<Paged<Person> & { leads: Lead[] }>('/people?pageSize=1');
  const departments = useQuery<{ name: string }[]>('/departments');
  const [form, setForm] = useState({ role: p.role as string, managerId: p.manager?.id ?? '', department: p.department ?? '', joinedOn: p.joinedOn ?? '' });
  const [asking, setAsking] = useState(false);
  const options = (leads.data?.leads ?? []).filter((l) => l.id !== p.id && (form.role !== 'MANAGER' || l.role === 'ADMIN'));

  const save = () => run('save', async () => {
    await api(`/org/${p.id}`, send('PATCH', { role: form.role, department: form.department, managerId: form.role === 'ADMIN' ? null : form.managerId || null, joinedOn: form.joinedOn || null }));
    toast(`${p.name} updated.`);
    done();
  });
  const setActive = (active: boolean) => run('active', async () => {
    await api(`/org/${p.id}`, send('PATCH', { active }));
    toast(active ? `${p.name} can sign in again.` : `${p.name} is deactivated.`);
    setAsking(false);
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Select label="Role" value={form.role} onValue={(role) => setForm({ ...form, role })} options={[['EMPLOYEE', 'Employee'], ['MANAGER', 'Manager'], ...(can('people.grantAdmin') ? [['ADMIN', 'Admin · HOD'] as [string, string]] : [])]} />
      {form.role !== 'ADMIN' && <Select label="Reports to" value={form.managerId} error={fields.managerId} hint={form.role === 'MANAGER' ? 'Managers report to an admin (HOD).' : undefined} onValue={(managerId) => setForm({ ...form, managerId })} options={[['', 'Nobody yet'], ...options.map((l) => [l.id, `${l.name} · ${ROLE_LABEL[l.role]}`] as [string, string])]} />}
      <Select label="Department" value={form.department} onValue={(department) => setForm({ ...form, department })} options={[...new Set([form.department, ...(departments.data ?? []).map((d) => d.name)])].filter(Boolean).map((d) => [d, d])} />
      <Input label="Joining date" type="date" value={form.joinedOn} onValue={(joinedOn) => setForm({ ...form, joinedOn })} hint="People who join during the year get the months that are left." />
      <p className="text-tiny text-muted">A request still waiting for the manager moves to the new manager. Everything else keeps its approvers.</p>
      {error && !asking && <Alert>{error.message}</Alert>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={!!busy || me.readOnly}>{busy === 'save' ? 'Saving…' : 'Save changes'}</button>
        <button type="button" className={p.active ? 'btn-danger' : 'btn-ghost'} disabled={!!busy || me.readOnly} onClick={() => (p.active ? setAsking(true) : setActive(true))}>{p.active ? 'Deactivate' : 'Reactivate'}</button>
      </div>
      {asking && (
        <Confirm title={`Deactivate ${p.name}?`} action="Deactivate" danger busy={busy === 'active'} onConfirm={() => setActive(false)} onClose={() => setAsking(false)}>
          <p>They can no longer sign in, and their undecided requests are cancelled. Their history stays, and you can reactivate them later.</p>
          <p>Remember to settle leftover days first, for example by encashing them under Adjust balance.</p>
          {error && <Alert>{error.message}</Alert>}
        </Confirm>
      )}
    </form>
  );
}

const KINDS: [string, string][] = [['COMP_OFF', 'Comp-off earned'], ['ENCASHMENT', 'Encash days'], ['CORRECTION', 'Correction']];
export function AdjustBalance({ ids, done }: { ids: string[]; done: () => void }) {
  const api = useApi();
  const { me } = useMe();
  const { busy, error, fields, run } = useAction();
  const [form, setForm] = useState({ kind: 'COMP_OFF', leaveType: 'COMPOFF', days: '1', year: String(me.year), reason: '' });
  const encash = form.kind === 'ENCASHMENT';
  const save = () => run('save', async () => {
    const days = Math.abs(Number(form.days)) * (encash ? -1 : Math.sign(Number(form.days)) || 1);
    await api('/balances/adjust', send('POST', { ...form, userIds: ids, days, year: Number(form.year) }));
    toast(`Balance updated for ${plural(ids.length, 'person', 'people')}.`);
    done();
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Select label="What for" value={form.kind} onValue={(kind) => setForm({ ...form, kind, leaveType: kind === 'COMP_OFF' ? 'COMPOFF' : 'ANNUAL' })} options={KINDS} />
      {form.kind === 'CORRECTION' && <Select label="Leave type" value={form.leaveType} error={fields.leaveType} onValue={(leaveType) => setForm({ ...form, leaveType })} options={me.balances.filter((b) => b.quota !== null).map((b) => [b.code, b.label])} />}
      <div className="grid grid-cols-2 gap-3">
        <Input label={encash ? 'Days to encash' : 'Days'} type="number" step="0.5" min={form.kind === 'CORRECTION' ? -60 : 0.5} max={60} required value={form.days} error={fields.days} hint={form.kind === 'CORRECTION' ? 'Use a minus to take days away.' : undefined} onValue={(days) => setForm({ ...form, days })} />
        <Select label="Year" value={form.year} onValue={(year) => setForm({ ...form, year })} options={[me.year - 1, me.year, me.year + 1].map((y) => [String(y), String(y)])} />
      </div>
      <Input label="Reason" required minLength={3} maxLength={200} value={form.reason} error={fields.reason} hint="The person sees this next to their balance." onValue={(reason) => setForm({ ...form, reason })} />
      {error && <Alert>{error.message}</Alert>}
      <button className="btn-primary" disabled={!!busy || me.readOnly}>{busy ? 'Saving…' : 'Save adjustment'}</button>
    </form>
  );
}

function DayPanel({ date }: { date: string }) {
  const { me, typeLabel } = useMe();
  const query = useQuery<TeamCalendar>(`/calendar?month=${date.slice(0, 7)}`);
  return (
    <Load query={query}>
      {(cal) => {
        const d = cal.days.find((x) => x.date === date)!;
        const off = cal.people.flatMap((p) => p.leaves.filter((l) => l.from <= date && l.to >= date).map((l) => ({ p, l })));
        return (
          <>
            <p className="text-small text-muted">{longDay(date)}</p>
            {d.holiday && <Alert tone="info">Holiday: {d.holiday}. No leave is needed.</Alert>}
            {d.weekend && !d.holiday && <Alert tone="info">This is a weekend.</Alert>}
            {d.blackout && <Alert tone="warning">Planned leave is not possible: {d.blackout}.</Alert>}
            {d.short.map((s) => <Alert key={s.name} tone="warning">{s.name} has {plural(s.present, 'person', 'people')} in and needs {s.need}.</Alert>)}
            <section>
              <h3 className="mb-2">{d.weekend || d.holiday ? 'On leave across this day' : off.length ? `${plural(off.length, 'person', 'people')} off` : 'Who is off'}</h3>
              {off.length === 0 ? <p className="text-small text-success">Nobody {me.role === 'EMPLOYEE' ? 'in your team ' : ''}is off.</p> : (
                <ul className="space-y-3">
                  {off.map(({ p, l }) => (
                    <li key={p.id + l.from} className="flex items-center gap-3 text-small">
                      <Avatar id={p.id} size={32} />
                      <span className="flex-1"><PersonLink id={p.id} name={p.name} /><span className="block text-tiny text-muted">{l.leaveType ? typeLabel(l.leaveType) : 'Off'} · {fmtRange(l.from, l.to)}{l.halfDay ? `, ${halfDayLabel(l.halfDay)}` : ''}</span></span>
                      {!l.approved && <span className="chip bg-warning-tint text-warning">Not decided</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <div className="flex flex-wrap gap-2">
              <Link className="btn-ghost" to={`/calendar?month=${date.slice(0, 7)}`}>Open the month</Link>
              {me.permissions.includes('leave.apply') && date >= todayIso() && !d.weekend && !d.holiday && !d.blackout && <Link className="btn-primary" to={`/apply?from=${date}&to=${date}`}>Apply for this day</Link>}
            </div>
          </>
        );
      }}
    </Load>
  );
}

const SLA = { ON_TRACK: ['On time', 'bg-success-tint text-success'], DUE_TODAY: ['Due today', 'bg-warning-tint text-warning'], LATE: ['Late', 'bg-danger-tint text-danger'] } as const;
export function SlaChip({ sla }: { sla: keyof typeof SLA | null }) {
  return sla ? <span className={`chip ${SLA[sla][1]}`}>{SLA[sla][0]}</span> : null;
}

/** Plain words for: who has it, since when, what they do, and by when. */
export function NextStep({ request: r }: { request: Detail['request'] }) {
  const { me } = useMe();
  const { next, daysWaiting, expectedBy, sla, escalated } = r.progress;
  const waitingFor = next?.id === me.id ? 'You' : next?.name;
  if (r.status === 'APPROVED') { const d = daysBetween(todayIso(), r.fromDate); return <p className="text-small">Approved. {d > 0 ? `The leave starts in ${plural(d, 'day')}.` : 'Nothing more to do.'}</p>; }
  if (r.status === 'REJECTED') return <p className="text-small">Rejected{r.lastComment ? `: “${r.lastComment}”` : ''}. The days are back in the balance, and a new request can be sent.</p>;
  if (r.status === 'EXPIRED') return <p className="text-small">Nobody decided before the leave started, so the request expired and the days are back in the balance. Talk to your manager, then apply again if needed.</p>;
  if (r.status === 'CANCELLED') return <p className="text-small">Cancelled. The days are back in the balance.</p>;
  if (r.status === 'INFO_REQUESTED') return <p className="text-small"><strong>{waitingFor}</strong> {next?.id === me.id ? 'need' : 'needs'} to answer a question. After that it goes back to the approver.</p>;
  const steps = r.requiresHod && r.status === 'PENDING_MANAGER' ? `If approved, it goes to ${r.progress.approvers[1]?.name} for the final decision.` : 'This is the final decision.';
  return (
    <div className="space-y-2 text-small">
      <p>{next?.id === me.id ? <strong>You</strong> : next && <PersonLink id={next.id} name={next.name} />} {next?.id === me.id ? 'have' : 'has'} had this {waited(daysWaiting)}. {steps}</p>
      {expectedBy && <p className="flex flex-wrap items-center gap-2 text-muted">{sla === 'LATE' ? `A decision was due by ${shortDay(expectedBy)}.` : `Expect a decision by ${shortDay(expectedBy)}.`} <SlaChip sla={sla} /></p>}
      {escalated && <p className="text-warning">The deadline passed, so the HOD has been asked to step in.</p>}
    </div>
  );
}

function RequestPanel({ id }: { id: string }) {
  const { me, typeLabel } = useMe();
  const query = useQuery<Detail>(`/leaves/${id}`);
  return (
    <Load query={query}>
      {({ request: r, timeline }) => (
        <>
          <div><p className="text-small text-muted">{r.employeeId === me.id ? 'Your' : `${r.employeeName}’s`} {typeLabel(r.leaveType).toLowerCase()}</p><p className="font-semibold">{fmtRange(r.fromDate, r.toDate)}</p></div>
          <div className="space-y-3 rounded-card bg-canvas p-4"><span className={`chip ${STATUS_META[r.status].className}`}>{STATUS_META[r.status].label}</span><NextStep request={r} /></div>
          <Link className="btn-primary w-full" to={r.employeeId === me.id ? `/leaves/${r._id}` : `/approvals/${r._id}`}>Open the request</Link>
          <section><h3 className="mb-4">So far</h3><Timeline entries={timeline} /></section>
        </>
      )}
    </Load>
  );
}

function LedgerPanel({ code, year, person }: { code: string; year: number; person?: string }) {
  const { me } = useMe();
  const { open } = usePanel();
  const query = useQuery<Ledger>(`/balances/${code}/ledger?year=${year}${person ? `&person=${encodeURIComponent(person)}` : ''}`);
  const go = (y: number) => open(['ledger', code, y, person].filter(Boolean).join(':'));
  const mine = !person || person === me.id;
  return (
    <Load query={query}>
      {({ balance: b, entries, next }) => (
        <>
          <div className="flex items-end justify-between gap-3">
            <div><p className="text-small text-muted">{b.label} in {year}</p><p className="font-display text-[3rem] leading-none">{b.available ?? 'No limit'}</p>{b.available !== null && <p className="text-small text-muted">{b.available === 1 ? 'day' : 'days'} left</p>}</div>
            <div className="flex gap-1"><button className="btn-ghost px-2.5" aria-label={`Show ${year - 1}`} disabled={year <= me.year - 1} onClick={() => go(year - 1)}><Icon name="left" size={16} /></button><button className="btn-ghost px-2.5" aria-label={`Show ${year + 1}`} disabled={year >= me.year + 1} onClick={() => go(year + 1)}><Icon name="right" size={16} /></button></div>
          </div>
          {next.length > 0 && <ul className="space-y-2 rounded-card bg-brand-tint/60 p-4 text-small">{next.map((n) => <li key={n}>{mine ? n : n.replace(/^You earn/, 'They earn')}</li>)}</ul>}
          <section>
            <h3 className="mb-1">How we got to this number</h3>
            {entries.length === 0 ? <p className="text-small text-muted">Nothing has been added or used this year.</p> : (
              <table className="w-full text-small">
                <thead className="text-left text-tiny text-muted"><tr><th className="py-2 font-medium">What</th><th className="py-2 text-right font-medium">Days</th><th className="py-2 text-right font-medium">Left</th></tr></thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="py-2.5 pr-2">{e.requestId ? <button className="link" onClick={() => open(`request:${e.requestId}`)}>{e.label}</button> : <span className="font-medium">{e.label}</span>}<span className="block text-tiny text-muted">{fmtDay(e.date)}{e.detail ? ` · ${e.detail}` : ''}</span></td>
                      <td className={`data py-2.5 text-right font-semibold ${e.days > 0 ? 'text-success' : 'text-ink'}`}>{e.days > 0 ? '+' : '−'}{Math.abs(e.days)}</td>
                      <td className="data py-2.5 text-right text-muted">{e.left ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="text-tiny text-muted">Days for requests that are still being decided are reserved. They come back if the request is rejected, cancelled or expires.</p>
        </>
      )}
    </Load>
  );
}


