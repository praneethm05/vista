import { useState } from 'react';
import { download, send, useAction, useApi, useQuery } from '../lib/api';
import { peopleFromCsv, type ImportRow } from '../lib/csv';
import { ROLE_LABEL, ago, plural } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters } from '../lib/nav';
import type { Lead, Paged, Person, Role } from '../lib/types';
import { Alert, Avatar, Confirm, Drawer, EmptyState, Input, Load, PageHeader, Pager, PersonLink, ReadOnlyNote, RoleTag, Search, Select, Skeleton, Tabs, toast, Filters } from '../components/ui';
import { AdjustBalance } from '../components/Panels';

type PeopleList = Paged<Person> & { leads: Lead[] };
const TABS: [string, string][] = [['list', 'Everyone'], ['teams', 'Teams'], ['invites', 'Invitations'], ['departments', 'Departments'], ['roles', 'Who can do what']];

export function PeoplePage() {
  const { me } = useMe();
  const { values: v, set } = useFilters({ tab: 'list' });
  const [adding, setAdding] = useState<'one' | 'many' | null>(null);
  return (
    <>
      <PageHeader title="People" action={<div className="flex gap-3"><button className="btn-ghost" onClick={() => setAdding('many')}>Import from a file</button><button className="btn-accent" onClick={() => setAdding('one')}>Add a person</button></div>} />
      {me.readOnly && <div className="mb-4"><ReadOnlyNote /></div>}
      <div className="mb-5"><Tabs label="Section" value={v.tab} onChange={(tab) => set({ tab })} tabs={TABS} /></div>
      {v.tab === 'teams' ? <Teams /> : v.tab === 'invites' ? <Invites /> : v.tab === 'departments' ? <Departments /> : v.tab === 'roles' ? <Roles /> : <Everyone />}
      {adding && <Drawer title={adding === 'one' ? 'Add a person' : 'Import people'} onClose={() => setAdding(null)}>{adding === 'one' ? <AddPerson done={() => setAdding(null)} /> : <ImportPeople done={() => { setAdding(null); set({ tab: 'invites' }); }} />}</Drawer>}
    </>
  );
}

function Everyone() {
  const { values: v, set, clear, active, query } = useFilters({ q: '', role: '', department: '', managerId: '', status: 'active', page: '1' });
  const list = useQuery<PeopleList>(`/people?${query}`, { keep: true });
  const departments = useQuery<{ name: string }[]>('/departments');
  const [chosen, setChosen] = useState<string[]>([]);
  const [adjusting, setAdjusting] = useState(false);
  const { me } = useMe();
  return (
    <>
      <Filters active={active.length} search={<Search label="Name, email or ID" value={v.q} onValue={(q) => set({ q })} />}>
        <Select label="Role" value={v.role} onValue={(role) => set({ role })} options={[['', 'Any'], ...Object.entries(ROLE_LABEL)]} />
        <Select label="Department" value={v.department} onValue={(department) => set({ department })} options={[['', 'Any'], ...(departments.data ?? []).map((d) => [d.name, d.name] as [string, string])]} />
        <Select label="Reports to" value={v.managerId} onValue={(managerId) => set({ managerId })} options={[['', 'Anyone'], ...(list.data?.leads ?? []).map((l) => [l.id, l.name] as [string, string])]} />
        <Select label="Show" value={v.status} onValue={(status) => set({ status })} options={[['active', 'Active'], ['noteam', 'Without a manager'], ['inactive', 'Deactivated'], ['all', 'All']]} />
        {active.length > 0 && <button className="btn-ghost" onClick={clear}>Clear filters</button>}
      </Filters>
      {chosen.length > 0 && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-brand/25 bg-brand-tint px-4 py-3 text-small"><strong className="flex-1">{plural(chosen.length, 'person', 'people')} selected</strong><button className="btn-ghost" onClick={() => setChosen([])}>Clear</button><button className="btn-primary" onClick={() => setAdjusting(true)}>Adjust their balance</button></div>}
      <Load query={list} skeleton={<Skeleton blocks={Array(6).fill('h-16')} />}>
        {(d) => (d.items.length === 0 ? <EmptyState title="Nobody matches" body="Try another name or fewer filters." action={<button className="btn-primary" onClick={clear}>Clear filters</button>} /> : (
          <div aria-busy={list.loading}>
            <ul className="card divide-y divide-line">
              {d.items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-small">
                  <input type="checkbox" className="size-4 accent-brand disabled:opacity-30" disabled={p.id === me.id || p.role === 'SYSADMIN'} aria-label={`Select ${p.name}`} checked={chosen.includes(p.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
                  <Avatar id={p.id} size={36} />
                  <span className="min-w-52 flex-[1.4]"><PersonLink id={p.id} name={p.name} /> <RoleTag role={p.role} /><span className="block break-all text-tiny text-muted">{p.email}</span></span>
                  <span className="min-w-32 flex-1">{p.department}<span className="block text-tiny text-muted">{p.jobTitle}</span></span>
                  <span className="min-w-32 flex-1 text-muted">{p.managerId ? <>Reports to <PersonLink id={p.managerId} name={p.managerName ?? 'someone'} /></> : p.role === 'EMPLOYEE' || p.role === 'MANAGER' ? <span className="font-semibold text-warning">No manager yet</span> : ''}</span>
                  <span className="data text-tiny text-muted">{p.employeeCode}</span>{!p.active && <span className="chip bg-line/60 text-muted">Deactivated</span>}
                </li>
              ))}
            </ul>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => set({ page: String(p) })} />
          </div>
        ))}
      </Load>
      {adjusting && <Drawer title="Adjust balance" onClose={() => setAdjusting(false)}><p className="text-small text-muted">The same change for {plural(chosen.length, 'person', 'people')}. For example, one comp-off day for everyone who worked on a release weekend.</p>{me.readOnly && <ReadOnlyNote />}<AdjustBalance ids={chosen} done={() => { setAdjusting(false); setChosen([]); }} /></Drawer>}
    </>
  );
}

/** Who reports to whom. */
function Teams() {
  const people = useQuery<Person[]>('/team/members');
  return (
    <Load query={people} skeleton={<Skeleton blocks={Array(6).fill('h-52')} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" />}>
      {(all) => {
        const leads = all.filter((p) => p.role === 'ADMIN' || p.role === 'MANAGER').sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
        const loose = all.filter((p) => p.role === 'EMPLOYEE' && !all.some((m) => m.id === p.managerId));
        const team = (title: React.ReactNode, key: string, members: Person[]) => (
          <li key={key} className="card p-4">{title}<ul className="mt-3 space-y-2 border-t border-line pt-3">{members.length === 0 ? <li className="text-tiny text-muted">Nobody reports to them yet.</li> : members.map((m) => <li key={m.id} className="flex items-center gap-2.5 text-small"><Avatar id={m.id} size={26} /><PersonLink id={m.id} name={m.name} /></li>)}</ul></li>
        );
        return (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {loose.length > 0 && team(<p className="font-semibold text-warning">Without a manager</p>, 'loose', loose)}
            {leads.map((l) => team(<div className="flex items-center gap-3"><Avatar id={l.id} size={38} /><div><PersonLink id={l.id} name={l.name} className="font-semibold" /><p className="text-tiny text-muted"><RoleTag role={l.role} /> {l.department}</p></div></div>, l.id, all.filter((p) => p.managerId === l.id)))}
          </ul>
        );
      }}
    </Load>
  );
}

interface Invite { _id: string; email: string; name: string; role: Role; department: string; createdAt: string }
function Invites() {
  const api = useApi();
  const { me } = useMe();
  const list = useQuery<Invite[]>('/org/invites');
  const { busy, error, run } = useAction();
  return (
    <>
      <p className="mb-4 text-small text-muted">These people get their role and team the moment they sign in with the email below.</p>
      {error && <div className="mb-4"><Alert>{error.message}</Alert></div>}
      <Load query={list}>
        {(d) => (d.length === 0 ? <EmptyState title="No open invitations" body="Everyone you added has signed in." /> : (
          <ul className="card divide-y divide-line">{d.map((i) => <li key={i._id} className="flex flex-wrap items-center gap-4 px-5 py-3 text-small"><span className="min-w-52 flex-1"><strong>{i.name}</strong> <RoleTag role={i.role} /><span className="block text-tiny text-muted">{i.email}</span></span><span className="text-muted">{i.department}</span><span className="text-tiny text-muted">Added {ago(i.createdAt)}</span><button className="text-tiny font-semibold text-danger" disabled={!!busy || me.readOnly} aria-label={`Cancel the invitation for ${i.name}`} onClick={() => run(i._id, async () => { await api(`/org/invites/${i._id}`, send('DELETE')); toast('Invitation cancelled.'); })}>Cancel</button></li>)}</ul>
        ))}
      </Load>
    </>
  );
}

function AddPerson({ done }: { done: () => void }) {
  const api = useApi();
  const { me, can } = useMe();
  const leads = useQuery<PeopleList>('/people?pageSize=1').data?.leads ?? [];
  const departments = useQuery<{ name: string }[]>('/departments').data ?? [];
  const { busy, error, fields, run } = useAction();
  const [form, setForm] = useState({ name: '', email: '', role: 'EMPLOYEE', managerId: '', department: '', jobTitle: '' });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const options = leads.filter((l) => form.role !== 'MANAGER' || l.role === 'ADMIN');
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run('add', async () => {
      const lead = leads.find((l) => l.id === form.managerId);
      await api('/org/invites', send('POST', { ...form, managerId: form.role === 'ADMIN' ? null : form.managerId || null, department: form.department || lead?.department || 'Unassigned' }));
      toast(`${form.name} is added.`);
      done();
    }); }}>
      {me.readOnly && <ReadOnlyNote />}
      <Input label="Full name" required value={form.name} error={fields.name} onValue={(name) => set({ name })} />
      <Input label="Work email" type="email" required value={form.email} error={fields.email} hint="They sign in with this address." onValue={(email) => set({ email })} />
      <Select label="Role" value={form.role} onValue={(role) => set({ role, managerId: '' })} options={[['EMPLOYEE', 'Employee'], ['MANAGER', 'Manager'], ...(can('people.grantAdmin') ? [['ADMIN', 'Admin · HOD'] as [string, string]] : [])]} />
      {form.role !== 'ADMIN' && <Select label="Reports to" value={form.managerId} error={fields.managerId} onValue={(managerId) => set({ managerId })} options={[['', 'Decide later'], ...options.map((l) => [l.id, `${l.name} · ${l.department}`] as [string, string])]} />}
      <Select label="Department" value={form.department} onValue={(department) => set({ department })} options={[['', 'Same as their manager'], ...departments.map((d) => [d.name, d.name] as [string, string])]} />
      <Input label="Job title" value={form.jobTitle} error={fields.jobTitle} onValue={(jobTitle) => set({ jobTitle })} />
      {error && <Alert>{error.message}</Alert>}
      <button className="btn-primary" disabled={!!busy || me.readOnly}>{busy ? 'Adding…' : 'Add person'}</button>
    </form>
  );
}

interface ImportResult { results: { row: number; name: string; ok: boolean; message: string }[]; ok: number }
/** Choose a file, see what would happen, then confirm. */
function ImportPeople({ done }: { done: () => void }) {
  const api = useApi();
  const { me } = useMe();
  const { busy, error, run } = useAction();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const read = (file: File) => run('check', async () => {
    setCheck(null);
    const parsed = peopleFromCsv(await file.text());
    setRows(parsed);
    setCheck(await api<ImportResult>('/org/import/check', send('POST', { rows: parsed })));
  });
  const template = () => download(new Blob(['\uFEFFName,Email,Role,Manager email,Department,Job title\r\n'], { type: 'text/csv' }), 'vista-people.csv');
  return (
    <>
      <ol className="list-decimal space-y-2 pl-5 text-small"><li><button className="link" onClick={template}>Download the empty file</button> and fill it in with Excel or Google Sheets.</li><li>Save it as CSV and choose it below. Nothing is added until you confirm.</li></ol>
      <Input label="CSV file" type="file" accept=".csv,text/csv" onValue={() => {}} onInput={(e) => { const f = e.currentTarget.files?.[0]; if (f) read(f); }} />
      {busy === 'check' && <p className="text-small text-muted">Checking…</p>}
      {error && <Alert>{error.message}</Alert>}
      {check && (
        <>
          <p className="text-small font-semibold">{check.ok} of {plural(check.results.length, 'person', 'people')} can be added</p>
          <ul className="space-y-1.5 text-small">{check.results.map((r) => <li key={r.row} className="flex justify-between gap-3"><span>{r.row}. {r.name}</span><span className={r.ok ? 'text-success' : 'text-right text-danger'}>{r.message}</span></li>)}</ul>
          {me.readOnly && <ReadOnlyNote />}
          <button className="btn-primary" disabled={!check.ok || !!busy || me.readOnly} onClick={() => run('add', async () => { const r = await api<ImportResult>('/org/import', send('POST', { rows })); toast(`${plural(r.ok, 'person', 'people')} added.`); done(); })}>{busy === 'add' ? 'Adding…' : `Add ${plural(check.ok, 'person', 'people')}`}</button>
          {check.ok < check.results.length && <p className="text-tiny text-muted">The others are skipped. Fix them in the file and import it again.</p>}
        </>
      )}
    </>
  );
}

interface Department { name: string; people: number; managers: string[]; minPresent: number }
function Departments() {
  const api = useApi();
  const { me } = useMe();
  const list = useQuery<Department[]>('/departments');
  const { set } = useFilters({ tab: 'list', department: '' });
  const { busy, error, fields, run } = useAction();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Department | null>(null);
  return (
    <>
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-4" onSubmit={(e) => { e.preventDefault(); run('add', async () => { await api('/departments', send('POST', { name })); setName(''); toast('Department added.'); }); }}>
        <Input label="New department" required maxLength={60} value={name} error={fields.name} onValue={setName} /><button className="btn-primary" disabled={!!busy || me.readOnly || name.trim().length < 2}>Add</button>
      </form>
      {error && !editing && !fields.name && <div className="mb-4"><Alert>{error.message}</Alert></div>}
      <Load query={list}>
        {(d) => <ul className="card divide-y divide-line">{d.map((x) => (
          <li key={x.name} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3 text-small">
            <strong className="min-w-36 flex-1">{x.name}</strong><button className="link" onClick={() => set({ tab: 'list', department: x.name })}>{plural(x.people, 'person', 'people')}</button>
            <span className="min-w-40 flex-1 text-muted">{x.managers.join(', ') || 'No manager'}</span><span className="text-muted">{x.minPresent ? `Needs ${x.minPresent} in` : 'No minimum'}</span>
            <button className="text-tiny font-semibold text-brand hover:underline" aria-label={`Edit ${x.name}`} onClick={() => setEditing(x)}>Edit</button>
          </li>))}</ul>}
      </Load>
      {editing && <Drawer title={editing.name} onClose={() => setEditing(null)}><EditDepartment d={editing} done={() => setEditing(null)} /></Drawer>}
    </>
  );
}

function EditDepartment({ d, done }: { d: Department; done: () => void }) {
  const api = useApi();
  const { me } = useMe();
  const { busy, error, fields, run } = useAction();
  const [name, setName] = useState(d.name);
  const [min, setMin] = useState(String(d.minPresent));
  const [asking, setAsking] = useState(false);
  const path = `/departments/${encodeURIComponent(d.name)}`;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run('save', async () => {
      if (Number(min) !== d.minPresent) await api(`${path}/staffing`, send('PUT', { minPresent: Number(min) }));
      if (name.trim() !== d.name) await api(path, send('PATCH', { name }));
      toast('Department updated.');
      done();
    }); }}>
      {me.readOnly && <ReadOnlyNote />}
      <Input label="Name" required maxLength={60} value={name} error={fields.name} hint="Everyone in it, and their requests, move to the new name." onValue={setName} />
      <Input label="People needed on a working day" type="number" min={0} max={d.people} value={min} error={fields.minPresent} hint={`Of ${d.people}. Approvers and the calendar warn when leave goes below this. 0 means no rule.`} onValue={setMin} />
      {error && !asking && <Alert>{error.message}</Alert>}
      <div className="flex gap-3"><button className="btn-primary" disabled={!!busy || me.readOnly}>{busy === 'save' ? 'Saving…' : 'Save'}</button>{d.people === 0 && <button type="button" className="btn-danger" disabled={!!busy || me.readOnly} onClick={() => setAsking(true)}>Remove</button>}</div>
      {asking && <Confirm title={`Remove ${d.name}?`} action="Remove" danger busy={busy === 'remove'} onClose={() => setAsking(false)} onConfirm={() => run('remove', async () => { await api(path, send('DELETE')); toast('Department removed.'); done(); })}><p>Nobody is in it, so nothing else changes.</p>{error && <Alert>{error.message}</Alert>}</Confirm>}
    </form>
  );
}

function Roles() {
  const list = useQuery<{ key: string; label: string; roles: Role[] }[]>('/permissions');
  const roles = Object.keys(ROLE_LABEL) as Role[];
  return (
    <Load query={list}>
      {(rows) => (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[620px] text-small">
            <thead><tr className="border-b border-line text-left"><th scope="col" className="px-5 py-3 font-semibold">Can they…</th>{roles.map((r) => <th key={r} scope="col" className="px-3 py-3 text-center font-semibold">{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>{rows.map((p) => <tr key={p.key} className="border-b border-line last:border-0"><th scope="row" className="px-5 py-3 text-left font-normal">{p.label}</th>{roles.map((r) => <td key={r} className={`px-3 py-3 text-center ${p.roles.includes(r) ? 'font-semibold text-success' : 'text-muted'}`}>{p.roles.includes(r) ? 'Yes' : 'No'}</td>)}</tr>)}</tbody>
          </table>
          <p className="border-t border-line px-5 py-3 text-tiny text-muted">The server enforces exactly this table. Nobody can ever decide their own leave, and only the people involved can open a request.</p>
        </div>
      )}
    </Load>
  );
}
