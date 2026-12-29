import { useState } from 'react';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { fmtRange, shortDay, todayIso } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters, usePanel } from '../lib/nav';
import type { Blackout, Holiday } from '../lib/types';
import { Alert, Confirm, Drawer, EmptyState, Input, Load, PageHeader, ReadOnlyNote, Select, Tabs, toast } from '../components/ui';

const LOCATIONS = ['Bengaluru', 'Mumbai', 'Pune', 'Hyderabad', 'Delhi NCR', 'Chennai', 'Remote'];
export const locationOptions: [string, string][] = LOCATIONS.map((l) => [l, l]);

export function HolidaysPage() {
  const { me, can } = useMe();
  const { open } = usePanel();
  const edit = can('holidays.manage');
  const { values: v, set } = useFilters({ year: String(me.year) });
  const list = useQuery<Holiday[]>(`/holidays?year=${v.year}${edit ? '' : '&mine=1'}`, { keep: true });
  const [editing, setEditing] = useState<Holiday | 'new' | null>(null);
  const today = todayIso();
  return (
    <>
      <PageHeader title="Holidays" note={edit ? 'All locations' : `For ${me.location || 'your location'}`} action={
        <div className="flex flex-wrap gap-3"><Tabs label="Year" value={v.year} onChange={(year) => set({ year })} tabs={[me.year, me.year + 1].map((y) => [String(y), y])} />{edit && <button className="btn-accent" onClick={() => setEditing('new')}>Add a holiday</button>}</div>} />
      {edit && me.readOnly && <div className="mb-4"><ReadOnlyNote /></div>}
      <Load query={list}>
        {(rows) => (rows.length === 0 ? <EmptyState title="No holidays yet" body="Nothing has been added for this year." /> : (
          <ul className="card divide-y divide-line">
            {rows.map((h) => (
              <li key={h._id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-small ${h.date < today ? 'text-muted' : ''}`}>
                <span className="data w-28">{shortDay(h.date)}</span>
                <button className="link flex-1" onClick={() => open(`day:${h.date}`)}>{h.name}</button>
                {h.optional && <span className="chip bg-info-tint text-info" title="A working day unless you use one of your restricted-holiday days">Restricted</span>}
                {h.location && <span className="chip bg-line/60 text-muted">{h.location} only</span>}
                {edit && <button className="text-tiny font-semibold text-brand hover:underline" onClick={() => setEditing(h)} aria-label={`Edit ${h.name}`}>Edit</button>}
              </li>
            ))}
          </ul>
        ))}
      </Load>
      <p className="mt-3 text-tiny text-muted">Restricted holidays are normal working days. To take one off, apply with the leave type “Restricted holiday”. Festivals that follow the moon can shift by a day, so HR confirms them each year.</p>
      <Blackouts edit={edit} />
      {editing && <Drawer title={editing === 'new' ? 'Add a holiday' : 'Edit holiday'} onClose={() => setEditing(null)}><HolidayForm h={editing === 'new' ? null : editing} year={v.year} done={() => setEditing(null)} /></Drawer>}
    </>
  );
}

function HolidayForm({ h, year, done }: { h: Holiday | null; year: string; done: () => void }) {
  const api = useApi();
  const { me } = useMe();
  const { busy, error, fields, run } = useAction();
  const [form, setForm] = useState({ date: h?.date ?? `${year}-01-01`, name: h?.name ?? '', location: h?.location ?? '', optional: !!h?.optional });
  const [asking, setAsking] = useState(false);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run('save', async () => { await api(h ? `/holidays/${h._id}` : '/holidays', send(h ? 'PUT' : 'POST', { ...form, location: form.location || null })); toast('Holiday saved.'); done(); }); }}>
      {me.readOnly && <ReadOnlyNote />}
      <Input label="Date" type="date" required value={form.date} error={fields.date} onValue={(date) => setForm({ ...form, date })} />
      <Input label="Name" required maxLength={60} value={form.name} error={fields.name} onValue={(name) => setForm({ ...form, name })} />
      <Select label="Who gets it" value={form.location} onValue={(location) => setForm({ ...form, location })} options={[['', 'Everyone'], ...locationOptions]} />
      <label className="flex items-start gap-3 text-small"><input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={form.optional} onChange={(e) => setForm({ ...form, optional: e.target.checked })} /><span><strong>Restricted holiday</strong><span className="block text-tiny text-muted">People choose whether to take it, from their restricted-holiday days.</span></span></label>
      <p className="text-tiny text-muted">New requests leave this day out. Requests already sent keep the number of days they were sent with.</p>
      {error && !asking && <Alert>{error.message}</Alert>}
      <div className="flex gap-3"><button className="btn-primary" disabled={!!busy || me.readOnly}>{busy === 'save' ? 'Saving…' : 'Save'}</button>{h && <button type="button" className="btn-danger" disabled={!!busy || me.readOnly} onClick={() => setAsking(true)}>Remove</button>}</div>
      {asking && <Confirm title={`Remove ${h!.name}?`} action="Remove" danger busy={busy === 'remove'} onClose={() => setAsking(false)} onConfirm={() => run('remove', async () => { await api(`/holidays/${h!._id}`, send('DELETE')); toast('Holiday removed.'); done(); })}><p>{shortDay(h!.date)} becomes a normal working day.</p>{error && <Alert>{error.message}</Alert>}</Confirm>}
    </form>
  );
}

function Blackouts({ edit }: { edit: boolean }) {
  const api = useApi();
  const { me } = useMe();
  const list = useQuery<Blackout[]>('/blackouts');
  const departments = useQuery<{ name: string }[]>(edit ? '/departments' : null);
  const { busy, error, fields, run } = useAction();
  const blank = { from: '', to: '', name: '', department: '' };
  const [form, setForm] = useState(blank);
  const shown = (list.data ?? []).filter((b) => edit || !b.department || b.department === me.department);
  if (!edit && !shown.length) return null;
  return (
    <section className="mt-10">
      <h2>Dates without planned leave</h2><p className="mb-4 mt-1 text-small text-muted">For release weeks, audits and similar. Sick, bereavement and parental leave are always possible.</p>
      {shown.length > 0 && <ul className="card mb-4 divide-y divide-line">{shown.map((b) => <li key={b._id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-small"><span className="min-w-52">{fmtRange(b.from, b.to)}</span><strong className="flex-1">{b.name}</strong><span className="text-muted">{b.department ?? 'Everyone'}</span>{edit && <button className="text-tiny font-semibold text-danger" disabled={me.readOnly || !!busy} aria-label={`Remove ${b.name}`} onClick={() => run('remove', async () => { await api(`/blackouts/${b._id}`, send('DELETE')); toast('Dates are open again.'); })}>Remove</button>}</li>)}</ul>}
      {edit && (
        <form className="card flex flex-wrap items-end gap-3 p-5" onSubmit={(e) => { e.preventDefault(); run('add', async () => { await api('/blackouts', send('POST', { ...form, department: form.department || null })); setForm(blank); toast('Dates blocked.'); }); }}>
          <Input label="First day" type="date" required min={todayIso()} value={form.from} onValue={(from) => setForm({ ...form, from, to: form.to < from ? from : form.to })} /><Input label="Last day" type="date" required min={form.from} value={form.to} error={fields.to} onValue={(to) => setForm({ ...form, to })} />
          <Input label="Why" required maxLength={60} placeholder="Release week" value={form.name} error={fields.name} onValue={(name) => setForm({ ...form, name })} />
          <Select label="For" value={form.department} onValue={(department) => setForm({ ...form, department })} options={[['', 'Everyone'], ...(departments.data ?? []).map((d) => [d.name, d.name] as [string, string])]} />
          <button className="btn-primary" disabled={!!busy || me.readOnly}>Block dates</button>{error && <div className="w-full"><Alert>{error.message}</Alert></div>}
        </form>
      )}
    </section>
  );
}
