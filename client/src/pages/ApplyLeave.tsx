import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { OPEN, STATUS_META, addDays, fmtRange, isoDay, plural, shortDay, todayIso } from '../lib/format';
import { useMe } from '../lib/me';
import type { Balance, Blackout, Detail, DocMeta, HalfDay, Holiday, LeaveRequest, LeaveTypes, Preview } from '../lib/types';
import { Alert, Confirm, Field, Load, PageHeader, PersonLink, Skeleton, Tabs, toast } from '../components/ui';
import { DateRangePicker } from '../components/DateRangePicker';
import { DocumentUpload } from '../components/Documents';

const FormSkeleton = () => <Skeleton blocks={['h-[46rem]', 'h-64']} className="grid gap-6 lg:grid-cols-[1.4fr_1fr]" />;

export function ApplyLeave() {
  const [params] = useSearchParams();
  const types = useQuery<LeaveTypes>('/leave-types');
  const day = (k: string) => { const v = params.get(k) ?? ''; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; };
  const from = day('from');
  const to = day('to') >= from ? day('to') : from;
  return (
    <>
      <PageHeader title="Apply for leave" back={{ to: '/leave', label: 'My leave' }} />
      <Load query={types} skeleton={<FormSkeleton />}>{(t) => <LeaveForm key={`${from}${to}`} rules={t} start={{ leaveType: t.types.some((x) => x.code === params.get('type')) ? params.get('type')! : 'ANNUAL', from, to, halfDay: null, reason: '', docs: [] }} />}</Load>
    </>
  );
}

export function EditLeave() {
  const { id } = useParams();
  const types = useQuery<LeaveTypes>('/leave-types');
  const detail = useQuery<Detail>(`/leaves/${id}`);
  return (
    <>
      <PageHeader title="Edit request" back={{ to: `/leaves/${id}`, label: 'Request' }} />
      <Load query={detail} skeleton={<FormSkeleton />}>
        {({ request: r, documents }) => (OPEN.includes(r.status) ? (
          <Load query={types} skeleton={<FormSkeleton />}>{(t) => <LeaveForm rules={t} editing={r} start={{ leaveType: r.leaveType, from: isoDay(r.fromDate), to: isoDay(r.toDate), halfDay: r.halfDay ?? null, reason: r.reason, docs: documents }} />}</Load>
        ) : <Alert tone="info">This request is already {STATUS_META[r.status].label.toLowerCase()}, so it can no longer be edited.</Alert>)}
      </Load>
    </>
  );
}

interface Draft { leaveType: string; from: string; to: string; halfDay: HalfDay; reason: string; docs: DocMeta[] }

/** Asks the server what the rules say about these dates, a moment after the last change. */
function usePreview(d: Draft, requestId?: string) {
  const api = useApi();
  const key = d.from && d.to && d.to >= d.from ? JSON.stringify({ leaveType: d.leaveType, fromDate: d.from, toDate: d.to, halfDay: d.halfDay, requestId }) : '';
  const [state, setState] = useState<{ key: string; data: Preview | null; error: string }>({ key: '', data: null, error: '' });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const t = setTimeout(() => {
      api<Preview>('/leaves/preview', { method: 'POST', body: key }).then((data) => alive && setState({ key, data, error: '' }), (e) => alive && setState({ key, data: null, error: (e as Error).message }));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [api, key]);
  const current = !!key && state.key === key;
  return { preview: current ? state.data : null, error: current ? state.error : '', checking: !!key && !current };
}

function LeaveForm({ rules, start, editing }: { rules: LeaveTypes; start: Draft; editing?: LeaveRequest }) {
  const api = useApi();
  const navigate = useNavigate();
  const { me } = useMe();
  const [draft, setDraft] = useState(start);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, fields, run } = useAction();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { preview, error: previewError, checking } = usePreview(draft, editing?._id);
  const thisYear = String(me.year);
  const nextYear = String(me.year + 1);
  const holidays = [...(useQuery<Holiday[]>(`/holidays?year=${thisYear}&mine=1`).data ?? []), ...(useQuery<Holiday[]>(`/holidays?year=${nextYear}&mine=1`).data ?? [])];
  const mine = useQuery<LeaveRequest[]>('/leaves/mine').data ?? [];
  const blackouts = useQuery<Blackout[]>('/blackouts').data ?? [];

  const type = rules.types.find((t) => t.code === draft.leaveType)!;
  const isRestricted = draft.leaveType === 'RESTRICTED';
  const earliest = addDays(todayIso(), -type.backdateDays);
  const min = editing && start.from < earliest ? start.from : earliest;
  const dirty = JSON.stringify(draft) !== JSON.stringify(start);
  useEffect(() => {
    if (!dirty || busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  // Everything still missing, in the order of the form. The same list explains the disabled button.
  const missing = [
    !draft.from && 'Choose your dates.',
    ...(preview?.problems.map((p) => p.message) ?? []),
    previewError,
    draft.reason.trim().length < 3 && 'Add a reason (at least 3 characters).',
    preview?.documentNeeded && !draft.docs.length && `Attach a document. ${preview.documentReason}`,
    editing && !dirty && 'Change something first.',
  ].filter(Boolean) as string[];
  const problems = preview?.problems ?? [];
  const ready = !missing.length && !!preview;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    run('submit', async () => {
      const body = { leaveType: draft.leaveType, fromDate: draft.from, toDate: draft.to, halfDay: draft.from === draft.to ? draft.halfDay : null, reason: draft.reason.trim(), documentIds: draft.docs.map((d) => d._id) };
      const saved = await api<LeaveRequest>(editing ? `/leaves/${editing._id}` : '/leaves', send(editing ? 'PUT' : 'POST', body));
      toast(editing ? 'Request updated. Approval starts again with your manager.' : saved.status === 'APPROVED' ? 'Approved automatically.' : 'Request sent.');
      navigate(`/leaves/${saved._id}`, { replace: !!editing });
    });
  }
  const back = editing ? `/leaves/${editing._id}` : '/leave';
  const optional = holidays.filter((h) => h.optional && h.date >= todayIso());

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <form onSubmit={submit} className="card space-y-7 p-5 sm:p-7" noValidate>
        {editing && <Alert tone="info">Saving sends the request back to the start: your manager is asked again, even if someone already approved it.</Alert>}
        <p className="text-tiny text-muted">Fields marked <span className="text-danger">*</span> are required.</p>
        <fieldset className="min-w-0">
          <legend className="label">Leave type<span className="text-danger" aria-hidden> *</span></legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {rules.types.map((t) => {
              const b = me.balances.find((x) => x.code === t.code);
              const active = t.code === draft.leaveType;
              return (
                <label key={t.code} className={`cursor-pointer rounded-control border p-3 transition focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${active ? 'border-brand bg-brand-tint' : 'border-line hover:border-brand/40'}`}>
                  <input type="radio" name="type" className="sr-only" checked={active} onChange={() => set({ leaveType: t.code, halfDay: null })} />
                  <span className="block text-small font-semibold">{t.label}</span>
                  <span className="text-tiny text-muted">{b?.available == null ? 'No yearly limit' : `${plural(b.available, 'day')} left`}</span>
                </label>
              );
            })}
          </div>
          <p className="mt-2 text-small text-muted">{type.description}</p>
        </fieldset>

        {isRestricted ? (
          <fieldset className="min-w-0">
            <legend className="label">Which holiday?<span className="text-danger" aria-hidden> *</span></legend>
            {optional.length === 0 ? <p className="text-small text-muted">There are no restricted holidays left in the calendar.</p> : (
              <div className="grid gap-2 sm:grid-cols-2">
                {optional.map((h) => (
                  <label key={h._id} className={`cursor-pointer rounded-control border p-3 text-small transition focus-within:outline-2 focus-within:outline-brand ${draft.from === h.date ? 'border-brand bg-brand-tint' : 'border-line hover:border-brand/40'}`}>
                    <input type="radio" name="holiday" className="sr-only" checked={draft.from === h.date} onChange={() => set({ from: h.date, to: h.date, halfDay: null })} />
                    <span className="block font-semibold">{h.name}</span><span className="text-tiny text-muted">{shortDay(h.date)} {h.date.slice(0, 4)}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        ) : (
          <fieldset className="min-w-0 space-y-3">
            <legend className="sr-only">Dates</legend>
            <DateRangePicker from={draft.from} to={draft.to} min={min} errors={fields} holidays={holidays.filter((h) => !h.optional)}
              leave={mine.filter((r) => r._id !== editing?._id && [...OPEN, 'APPROVED'].includes(r.status)).map((r) => ({ from: r.fromDate, to: r.toDate, label: STATUS_META[r.status].label.toLowerCase() }))}
              blocked={type.protected || type.backdateDays ? [] : blackouts.filter((b) => !b.department || b.department === me.department).map((b) => ({ from: b.from, to: b.to, label: b.name }))}
              onChange={(from, to) => set({ from, to, ...(from !== to ? { halfDay: null } : {}) })} />
            {draft.from && draft.from === draft.to && <div className="flex flex-wrap items-center gap-3"><span className="text-small font-semibold">How long?</span><Tabs label="How long" value={draft.halfDay ?? ''} onChange={(v) => set({ halfDay: (v || null) as HalfDay })} tabs={[['', 'Whole day'], ['FIRST', 'Morning'], ['SECOND', 'Afternoon']]} /></div>}
          </fieldset>
        )}

        <Field label="Reason" required error={fields.reason} hint={`${draft.reason.length} of 500 characters. Only your approvers can read this.`}>
          {(f) => <textarea {...f} rows={3} className="field" maxLength={500} placeholder="e.g. Family wedding in Mysuru" value={draft.reason} onChange={(e) => set({ reason: e.target.value })} />}
        </Field>

        {(preview?.documentNeeded || type.documentAlways || draft.docs.length > 0) && (
          <div className="space-y-3 rounded-card border border-accent/30 bg-accent-tint/50 p-4">
            <p className="text-small font-semibold">Supporting document{(preview?.documentNeeded || type.documentAlways) && <span className="text-danger" aria-hidden> *</span>}</p>
            {preview?.documentReason && <p className="text-small text-muted">{preview.documentReason}</p>}
            <DocumentUpload value={draft.docs} onChange={(docs) => set({ docs })} />
          </div>
        )}

        {error && <Alert>{error.message}</Alert>}
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <button className="btn-primary" disabled={!ready || !!busy} aria-describedby="todo">{busy ? 'Sending…' : editing ? 'Save changes' : 'Submit request'}</button>
            <button type="button" className="btn-ghost" onClick={() => (dirty ? setLeaving(true) : navigate(back))}>Cancel</button>
          </div>
          <div id="todo" aria-live="polite" className="text-small text-muted">
            {checking ? 'Checking these dates…' : missing.length > 0 && <><p>Before you can {editing ? 'save' : 'submit'}:</p><ul className="ml-4 list-disc">{missing.map((m) => <li key={m}>{m}</li>)}</ul></>}
          </div>
        </div>
      </form>
      <Summary draft={draft} preview={preview} checking={checking} problems={problems} balance={me.balances.find((b) => b.code === draft.leaveType)} />
      {leaving && <Confirm title="Leave without sending?" action="Discard" danger cancel="Keep editing" onConfirm={() => navigate(back)} onClose={() => setLeaving(false)}><p>What you entered on this page will be lost.</p></Confirm>}
    </div>
  );
}

function Summary({ draft, preview, checking, problems, balance }: { draft: Draft; preview: Preview | null; checking: boolean; problems: Preview['problems']; balance?: Balance }) {
  const d = preview?.days;
  // A range that cannot be sent must not look as if it would use days.
  const valid = !!preview && problems.length === 0;
  return (
    <aside className="card h-fit space-y-5 p-5 sm:p-6 lg:sticky lg:top-24" aria-label="Summary" aria-busy={checking}>
      <h3>Summary</h3>
      {!draft.from ? <p className="text-small text-muted">Pick your dates to see how many days this uses and who approves it.</p> : (
        <div className={checking ? 'opacity-50' : ''}>
          <p className="text-small font-medium">{fmtRange(draft.from, draft.to || draft.from)}</p>
          {d && valid && <p className="mt-1 flex items-baseline gap-2"><span className="font-display text-[3rem] leading-none">{d.working}</span><span className="text-small text-muted">working {d.working === 1 ? 'day' : 'days'}</span></p>}
          {d && (d.weekend > 0 || d.holidays.length > 0) && (
            <ul className="mt-1 text-tiny text-muted">
              {d.weekend > 0 && <li>{plural(d.weekend, 'weekend day')} not counted</li>}
              {d.holidays.map((h) => <li key={h.date}>{h.name}, {shortDay(h.date)}: holiday, not counted</li>)}
            </ul>
          )}
        </div>
      )}
      {problems.length > 0 && <ul className="space-y-2">{problems.map((p) => <li key={p.code}><Alert tone="warning">{p.message}</Alert></li>)}</ul>}
      {valid && balance?.quota != null && preview.balances.map((b) => b.after !== null && (
        <p key={b.year} className="text-small text-muted">{balance.label} {b.year}: <strong className="text-ink">{b.available} now, {b.after} after this</strong></p>
      ))}
      {valid && (
        <div className="space-y-2">
          <p className="label mb-0">Who approves</p>
          <ol className="flex flex-wrap items-center gap-2 text-small">{preview.route.map((p, i) => <li key={p.id} className="flex items-center gap-2">{i > 0 && <span className="text-muted">then</span>}<PersonLink id={p.id} name={p.name} /></li>)}</ol>
          <p className="text-tiny text-muted">{preview.routeReason}</p>
        </div>
      )}
    </aside>
  );
}
