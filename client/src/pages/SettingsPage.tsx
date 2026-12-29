import { useState } from 'react';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { plural } from '../lib/format';
import { useMe } from '../lib/me';
import type { LeaveTypes, Policy } from '../lib/types';
import { Alert, Dialog, Input, Load, PageHeader, PersonLink, ReadOnlyNote, Select, Skeleton, toast } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function SettingsPage() {
  const policy = useQuery<Policy>('/settings');
  const types = useQuery<LeaveTypes>('/leave-types');
  const skeleton = <Skeleton blocks={['h-[40rem]', 'h-80']} className="grid gap-6 lg:grid-cols-[1.5fr_1fr]" />;
  return <><PageHeader title="Leave policy" /><Load query={policy} skeleton={skeleton}>{(p) => <Load query={types} skeleton={skeleton}>{(t) => <PolicyForm key={JSON.stringify(p)} saved={p} types={t} />}</Load>}</Load></>;
}

interface Simulation { types: { code: string; label: string; changed: number; belowZero: { id: string; name: string; before: number; after: number }[] }[]; route: { requests: number; before: number; after: number }; words: string[] }

/** What is different, in words, for the confirmation. */
function changesOf(a: Policy, b: Policy, label: (code: string) => string) {
  const list: { what: string; before: string; after: string }[] = [];
  const add = (what: string, x: unknown, y: unknown) => { if (String(x) !== String(y)) list.push({ what, before: String(x), after: String(y) }); };
  add('Two approvals for leave longer than (days)', a.longLeaveThresholdDays, b.longLeaveThresholdDays);
  add('Approvers decide within (working days)', a.approvalSlaDays, b.approvalSlaDays);
  add('Approved leave can be taken back until (days before)', a.cancelNoticeDays, b.cancelNoticeDays);
  add('Approve automatically up to (days)', a.autoApproveMaxDays || 'Off', b.autoApproveMaxDays || 'Off');
  add('Carried days lapse at the end of', MONTHS[a.carryExpiryMonth - 1], MONTHS[b.carryExpiryMonth - 1]);
  for (const code of Object.keys(a.quotas)) {
    add(`${label(code)}: days a year`, a.quotas[code], b.quotas[code]);
    add(`${label(code)}: earned monthly`, a.monthlyAccrual.includes(code) ? 'Yes' : 'No', b.monthlyAccrual.includes(code) ? 'Yes' : 'No');
    add(`${label(code)}: days carried over`, a.carryForward[code] ?? 0, b.carryForward[code] ?? 0);
  }
  return list;
}

function PolicyForm({ saved, types }: { saved: Policy; types: LeaveTypes }) {
  const api = useApi();
  const { me } = useMe();
  const { busy, error, fields, run } = useAction();
  const [form, setForm] = useState(saved);
  const [preview, setPreview] = useState<Simulation | null>(null);
  const label = (code: string) => types.types.find((t) => t.code === code)?.label ?? code;
  const changes = changesOf(saved, form, label);
  const body = { ...form, quotas: Object.fromEntries(Object.entries(form.quotas).filter(([, v]) => v !== null)) };
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const field = (key: 'longLeaveThresholdDays' | 'approvalSlaDays' | 'cancelNoticeDays' | 'autoApproveMaxDays', text: string, hint: string, min: number, max: number) =>
    <Input label={text} type="number" min={min} max={max} value={form[key]} error={fields[key]} hint={hint} onValue={(v) => setForm({ ...form, [key]: num(v) })} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
      <form className="card min-w-0 space-y-7 p-5 sm:p-7" onSubmit={(e) => { e.preventDefault(); run('preview', async () => setPreview(await api<Simulation>('/settings/simulate', send('POST', body)))); }}>
        {me.readOnly && <ReadOnlyNote />}
        <div className="grid gap-5 sm:grid-cols-2">
          {field('longLeaveThresholdDays', 'Two approvals for leave longer than', 'Consecutive days, weekends and holidays included. Longer leave also needs a document.', 1, 30)}
          {field('approvalSlaDays', 'Approvers decide within', 'Working days. After that the HOD is asked to step in.', 1, 30)}
          {field('cancelNoticeDays', 'Approved leave can be taken back until', 'Days before it starts.', 0, 60)}
          {field('autoApproveMaxDays', 'Approve automatically up to', 'Days, for earned and casual leave when nobody else is off. 0 = always ask a person. Sick, wellness, parental and bereavement leave always goes to a person.', 0, 5)}
        </div>
        <fieldset className="min-w-0">
          <legend className="label">Days a year</legend>
          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full min-w-[460px] text-small">
              <thead className="bg-canvas text-left text-tiny text-muted"><tr><th scope="col" className="px-4 py-2 font-medium">Leave type</th><th scope="col" className="py-2 font-medium">Days a year</th><th scope="col" className="py-2 font-medium">Earned monthly</th><th scope="col" className="py-2 font-medium">Carry over at most</th></tr></thead>
              <tbody>
                {types.types.map((t) => (
                  <tr key={t.code} className="border-t border-line">
                    <th scope="row" className="px-4 py-2 text-left font-medium">{t.label}</th>
                    {form.quotas[t.code] === null ? <td colSpan={3} className="py-2 text-muted">No yearly limit</td> : t.code === 'COMPOFF' ? <td colSpan={3} className="py-2 text-muted">Added by HR for each person</td> : <>
                      <td className="py-2"><input type="number" min={0} max={365} aria-label={`${t.label}, days a year`} className="field data w-20 py-1.5" value={form.quotas[t.code] ?? 0} onChange={(e) => setForm({ ...form, quotas: { ...form.quotas, [t.code]: num(e.target.value) } })} /></td>
                      <td className="py-2"><input type="checkbox" className="size-4 accent-brand" aria-label={`${t.label}, earned monthly`} checked={form.monthlyAccrual.includes(t.code)} onChange={(e) => setForm({ ...form, monthlyAccrual: e.target.checked ? [...form.monthlyAccrual, t.code] : form.monthlyAccrual.filter((c) => c !== t.code) })} /></td>
                      <td className="py-2"><input type="number" min={0} max={365} aria-label={`${t.label}, days carried over`} className="field data w-20 py-1.5" value={form.carryForward[t.code] ?? 0} onChange={(e) => setForm({ ...form, carryForward: { ...form.carryForward, [t.code]: num(e.target.value) } })} /></td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </fieldset>
        {Object.values(form.carryForward).some((d) => d > 0) && <div className="max-w-60"><Select label="Carried days lapse at the end of" value={String(form.carryExpiryMonth)} onValue={(m) => setForm({ ...form, carryExpiryMonth: Number(m) })} options={MONTHS.map((m, i) => [String(i + 1), m])} /></div>}
        {error && !preview && <Alert>{error.message}</Alert>}
        <div className="flex flex-wrap items-center gap-3"><button className="btn-primary" disabled={!!busy || !changes.length}>{busy === 'preview' ? 'Checking…' : 'Review changes'}</button>{changes.length > 0 && <button type="button" className="btn-ghost" onClick={() => setForm(saved)}>Undo changes</button>}<span className="text-small text-muted">{changes.length ? plural(changes.length, 'change') : 'Nothing changed yet'}</span></div>
      </form>
      <aside className="card h-fit space-y-3 p-5 text-small sm:p-6 lg:sticky lg:top-24"><h3>Today’s policy in plain words</h3><ul className="list-disc space-y-2 pl-4 text-muted">{types.policyInWords.map((w) => <li key={w}>{w}</li>)}</ul></aside>

      {preview && (
        <Dialog title="Change the policy?" onClose={() => setPreview(null)}>
          <div className="max-h-[55vh] space-y-5 overflow-y-auto text-small">
            <table className="w-full"><thead className="text-left text-tiny text-muted"><tr><th className="pb-1 font-medium">What</th><th className="pb-1 font-medium">Now</th><th className="pb-1 font-medium">New</th></tr></thead><tbody>{changes.map((c) => <tr key={c.what} className="border-t border-line"><td className="py-2 pr-3">{c.what}</td><td className="data py-2 pr-3 text-muted">{c.before}</td><td className="data py-2 font-semibold">{c.after}</td></tr>)}</tbody></table>
            <div className="space-y-2">
              <p className="font-semibold">Who this affects</p>
              {preview.types.length === 0 && <p className="text-muted">Nobody’s balance changes.</p>}
              {preview.types.map((t) => <div key={t.code}><p>{t.label}: the balance of {plural(t.changed, 'person', 'people')} changes.</p>{t.belowZero.length > 0 && <Alert tone="warning">{plural(t.belowZero.length, 'person', 'people')} would be below zero: {t.belowZero.map((p, i) => <span key={p.id}>{i > 0 && ', '}<PersonLink id={p.id} name={p.name} /> ({p.after})</span>)}. Their approved leave stays, but they cannot take more.</Alert>}</div>)}
              {preview.route.before !== preview.route.after && <p>Of {plural(preview.route.requests, 'request')} in the last 90 days, {preview.route.after} would have needed two approvals instead of {preview.route.before}.</p>}
            </div>
            <p className="text-muted">Balances for this year change at once. Requests already sent keep their approval route. Everyone is told, and the change goes into the audit log.</p>
            {error && <Alert>{error.message}</Alert>}
          </div>
          <div className="flex justify-end gap-3"><button className="btn-ghost" onClick={() => setPreview(null)}>Go back</button><button className="btn-primary" disabled={!!busy || me.readOnly} onClick={() => run('save', async () => { await api('/settings', send('PUT', body)); setPreview(null); toast('Policy saved.'); })}>{busy === 'save' ? 'Saving…' : me.readOnly ? 'Read-only in the demo' : 'Save policy'}</button></div>
        </Dialog>
      )}
    </div>
  );
}
