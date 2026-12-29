import { useQuery } from '../lib/api';
import { STATUS_META, plural } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters } from '../lib/nav';
import type { Paged, Status } from '../lib/types';
import { Alert, Avatar, DatesLink, EmptyState, Input, Load, PageHeader, Pager, PersonLink, Select, StatusBadge, Filters } from '../components/ui';

interface Row { _id: string; employeeId: string; employeeName: string; department: string; leaveType: string | null; fromDate: string; toDate: string; workingDays: number; status: Status; canOpen: boolean }

/** The list behind a dashboard number: same people, same dates. */
export function RequestsPage() {
  const { me, typeLabel } = useMe();
  const { values: v, set, clear, active, query } = useFilters({ status: '', type: '', from: '', to: '', page: '1' });
  const list = useQuery<Paged<Row> & { hidden: number }>(`/stats/requests?${query}`, { keep: true });
  return (
    <>
      <PageHeader title="Leave requests" note={list.data ? plural(list.data.total + list.data.hidden, 'request') : 'Loading…'} back={{ to: '/dashboard', label: 'Dashboard' }} />
      <Filters active={active.length}>
        <Select label="Status" value={v.status} onValue={(status) => set({ status })} options={[['', 'Any'], ['OPEN', 'Not decided yet'], ...Object.entries(STATUS_META).map(([k, m]) => [k, m.short] as [string, string])]} />
        <Select label="Leave type" value={v.type} onValue={(type) => set({ type })} options={[['', 'Any'], ...me.balances.map((b) => [b.code, b.label] as [string, string])]} />
        <Input label="Starts from" type="date" value={v.from} onValue={(from) => set({ from })} /><Input label="until" type="date" value={v.to} min={v.from} onValue={(to) => set({ to })} />
        {active.length > 0 && <button className="btn-ghost" onClick={clear}>Clear filters</button>}
      </Filters>
      <Load query={list}>
        {(d) => (
          <>
            {d.hidden > 0 && <div className="mb-4"><Alert tone="info">{plural(d.hidden, 'request')} {d.hidden === 1 ? 'is' : 'are'} not listed: this kind of leave is private, and only the approvers can see who took it.</Alert></div>}
            {d.items.length === 0 ? !d.hidden && <EmptyState title="No request matches" body="Try other dates or a different status." /> : (
              <ul className="card divide-y divide-line">
                {d.items.map((r) => (
                  <li key={r._id} className="flex flex-wrap items-center gap-x-5 gap-y-2 p-4 text-small">
                    <Avatar id={r.employeeId} size={34} />
                    <span className="min-w-40 flex-1"><PersonLink id={r.employeeId} name={r.employeeName} /><span className="block text-tiny text-muted">{r.department}</span></span>
                    <span className="min-w-40 flex-1">{r.leaveType ? typeLabel(r.leaveType) : 'Leave'}<span className="block text-tiny text-muted">{r.leaveType ? plural(r.workingDays, 'working day') : 'Kind of leave is private'}</span></span>
                    <DatesLink from={r.fromDate} to={r.toDate} />
                    <StatusBadge status={r.status} short requestId={r.canOpen ? r._id : undefined} />
                  </li>
                ))}
              </ul>
            )}
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => set({ page: String(p) })} />
          </>
        )}
      </Load>
    </>
  );
}
