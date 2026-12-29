import { Link } from 'react-router-dom';
import { download, useAction, useApi, useQuery } from '../lib/api';
import { fmtTime, plural } from '../lib/format';
import { useFilters } from '../lib/nav';
import type { AuditRow, Paged } from '../lib/types';
import { Alert, EmptyState, Input, Load, PageHeader, Pager, PersonLink, RoleTag, Search, Select, Skeleton, Filters } from '../components/ui';
import { Changes } from '../components/Timeline';

export function AuditPage() {
  const api = useApi();
  const { values: v, set, clear, active, query } = useFilters({ q: '', action: '', requestId: '', from: '', to: '', page: '1' });
  const list = useQuery<Paged<AuditRow> & { actions: { code: string; label: string }[] }>(`/audit?${query}`, { keep: true });
  const { busy, error, run } = useAction();
  return (
    <>
      <PageHeader title="Audit log" note={list.data ? plural(list.data.total, 'entry', 'entries') : 'Loading…'} action={<button className="btn-ghost" disabled={!!busy} onClick={() => run('csv', async () => download(await api<Blob>(`/audit/export?${query}`), 'vista-audit-log.csv'))}>{busy ? 'Preparing…' : 'Download for Excel'}</button>} />
      {error && <div className="mb-4"><Alert>{error.message}</Alert></div>}
      <Filters active={active.length} search={<Search label="Search by person" value={v.q} onValue={(q) => set({ q })} />}>
        <Select label="What happened" className="max-w-64" value={v.action} onValue={(action) => set({ action })} options={[['', 'Everything except emails'], ...(list.data?.actions ?? []).map((a) => [a.code, a.label] as [string, string])]} />
        <Input label="From" type="date" value={v.from} onValue={(from) => set({ from })} /><Input label="until" type="date" value={v.to} min={v.from} onValue={(to) => set({ to })} />
        {active.length > 0 && <button className="btn-ghost" onClick={clear}>Clear filters</button>}
      </Filters>
      {v.requestId && <div className="mb-4"><Alert tone="info">Showing one request only.</Alert></div>}
      <Load query={list} skeleton={<Skeleton blocks={Array(6).fill('h-20')} />}>
        {(d) => (d.items.length === 0 ? <EmptyState title="No entry matches" body="Try another person or other dates." /> : (
          <div aria-busy={list.loading}>
            <ol className="card divide-y divide-line">
              {d.items.map((e) => (
                <li key={e._id} className="grid gap-x-6 gap-y-1 px-5 py-4 text-small sm:grid-cols-[1fr_auto]">
                  <div>
                    <p><PersonLink id={e.actorId} name={e.actorName} /> <RoleTag role={e.actorRole} /></p>
                    <p className="mt-1"><strong>{e.label}</strong>{e.about && <span className="text-muted"> · about <PersonLink id={e.aboutId} name={e.about} /></span>}</p>
                    {(e.from || e.to) && e.from !== e.to && <p className="text-tiny text-muted">{[e.from, e.to].filter(Boolean).join(' → ')}</p>}
                    {e.comment && <p className="mt-1.5 text-muted">“{e.comment}”</p>}
                    {e.commentHidden && <p className="mt-1.5 text-tiny text-muted">The text is visible only to the people involved.</p>}
                    <Changes changes={e.changes} />
                  </div>
                  <div className="text-tiny text-muted sm:text-right"><p className="whitespace-nowrap">{fmtTime(e.at)}</p>{e.requestId && <p className="mt-1 flex gap-3 sm:justify-end">{e.canOpen && <Link className="font-semibold text-brand hover:underline" to={`/leaves/${e.requestId}`}>Open request</Link>}{!v.requestId && <button className="font-semibold text-brand hover:underline" onClick={() => set({ requestId: e.requestId!, q: '', action: '' })}>Its history</button>}</p>}</div>
                </li>
              ))}
            </ol>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => set({ page: String(p) })} />
          </div>
        ))}
      </Load>
    </>
  );
}
