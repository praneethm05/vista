import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { ApiError, refreshAll, send, useAction, useApi, useQuery } from '../lib/api';
import { fmtRange, halfDayLabel, plural } from '../lib/format';
import { useMe } from '../lib/me';
import { usePanel } from '../lib/nav';
import type { Detail, QueueItem } from '../lib/types';
import { Alert, Avatar, DatesLink, Field, Load, PageHeader, PersonLink, StatusBadge, toast } from '../components/ui';
import { ApprovalSteps, Timeline } from '../components/Timeline';
import { DocumentList } from '../components/Documents';
import { NextStep } from '../components/Panels';
import { DetailSkeleton } from './RequestDetail';

export function ApprovalDetail() {
  const { id } = useParams();
  const { me, typeLabel } = useMe();
  const query = useQuery<Detail<QueueItem>>(`/approvals/${id}`);
  return (
    <Load query={query} skeleton={<DetailSkeleton />}>
      {({ request: r, timeline, documents }) => {
        if (r.employeeId === me.id) return <Navigate to={`/leaves/${r._id}`} replace />;
        return (
          <>
            <PageHeader title={r.employeeName} back={{ to: '/approvals', label: 'Approvals' }} />
            <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
              <div className="space-y-6">
                <section className="card space-y-6 p-5 sm:p-7">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-4"><Avatar id={r.employeeId} size={52} /><div><p className="font-semibold"><PersonLink id={r.employeeId} name={r.employeeName} /></p><p className="text-small text-muted">{r.department} · {typeLabel(r.leaveType)}</p></div></div>
                    <StatusBadge status={r.status} />
                  </div>
                  <div><DatesLink from={r.fromDate} to={r.toDate} className="text-subtitle font-semibold" /><p className="mt-1 text-small text-muted">{r.halfDay ? `Half a day, ${halfDayLabel(r.halfDay)}` : `${plural(r.workingDays, 'working day')} · ${plural(r.calendarDays, 'calendar day')}`}{r.holidays?.length ? ` · not counted: ${r.holidays.map((h) => h.name).join(', ')}` : ''}</p></div>
                  <ApprovalSteps requiresHod={r.requiresHod} status={r.status} />
                  <div className="rounded-card bg-canvas p-4"><NextStep request={r} /></div>
                  <div><p className="label">Reason</p><p>{r.reason}</p></div>
                  <div><p className="label">Documents</p><DocumentList docs={documents} canVerify /></div>
                  {r.handover && <div><p className="label">Cover</p><p className="text-small"><PersonLink id={r.handover.coverId} name={r.handover.coverName} />{r.handover.items.length > 0 && `, ${r.handover.items.filter((i) => i.done).length} of ${r.handover.items.length} handover steps done`}</p></div>}
                </section>
                {(r.myTurn || r.canOverride) && <Decide key={r.status} r={r} />}
              </div>
              <aside className="space-y-6">
                <BeforeYouDecide r={r} />
                <section className="card p-5 sm:p-6"><h3 className="mb-4">Activity</h3><Timeline entries={timeline} /></section>
              </aside>
            </div>
          </>
        );
      }}
    </Load>
  );
}

const TONE = { LOW: 'success', MEDIUM: 'warning', HIGH: 'danger' } as const;
function BeforeYouDecide({ r }: { r: QueueItem }) {
  const { open } = usePanel();
  const { balance, balanceAfterApproval: after, teamClashes, coverage } = r.insights;
  const decided = ['REJECTED', 'CANCELLED', 'EXPIRED'].includes(r.status);
  return (
    <section className="card space-y-5 p-5 sm:p-6">
      <h3>{r.myTurn ? 'Before you decide' : 'Impact'}</h3>
      {!decided && <Alert tone={TONE[coverage.level]}>{coverage.text}</Alert>}
      {teamClashes.length > 0 && <ul className="space-y-2 text-small">{teamClashes.map((c) => <li key={c._id} className="flex flex-wrap justify-between gap-2"><span className="font-medium">{c.employeeName}{c.status !== 'APPROVED' && <span className="font-normal text-muted"> (not decided)</span>}</span><DatesLink from={c.fromDate} to={c.toDate} /></li>)}</ul>}
      {balance && balance.quota !== null ? (
        <button className="w-full rounded-control border border-line p-3 text-left text-small transition hover:border-brand/40" onClick={() => open(`ledger:${balance.code}:${r.fromDate.slice(0, 4)}:${r.employeeId}`)}>
          <span className="text-muted">{balance.label}{decided ? '' : ' left after this'}</span>
          <span className="flex items-baseline gap-2"><span className={`font-display text-[2.25rem] leading-none ${(after ?? 0) < 0 ? 'text-danger' : ''}`}>{after}</span><span className="text-muted">of {balance.total} days</span></span>
        </button>
      ) : <p className="text-small text-muted">This leave type has no yearly limit.</p>}
    </section>
  );
}

type Decision = 'APPROVE' | 'REJECT' | 'REQUEST_INFO';
function Decide({ r }: { r: QueueItem }) {
  const api = useApi();
  const { busy, error, run } = useAction();
  const [comment, setComment] = useState('');
  const [need, setNeed] = useState('');
  const toHod = r.status === 'PENDING_MANAGER' && r.requiresHod;
  const override = !r.myTurn && r.canOverride;
  const s = r.insights.coverage.suggestion;

  const decide = (action: Decision) => {
    if ((action !== 'APPROVE' || override) && !comment.trim()) {
      setNeed(action === 'REJECT' ? 'Say why, so the employee knows what to do next.' : action === 'REQUEST_INFO' ? 'Write what you need to know.' : 'Say why you are stepping in for the manager.');
      return;
    }
    run(action, async () => {
      try {
        await api(`/approvals/${r._id}/actions`, send('POST', { action, comment, override }));
        toast({ APPROVE: toHod && !override ? 'Approved and sent to the HOD.' : 'Leave approved.', REJECT: 'Leave rejected. The employee has been told.', REQUEST_INFO: 'Question sent.' }[action]);
      } catch (e) {
        if ((e as ApiError).status === 409) refreshAll(); // someone was faster: show how it stands now
        throw e;
      }
    });
  };
  return (
    <section className="card space-y-4 p-5 sm:p-7" aria-label="Your decision">
      <h3>Your decision</h3>
      {r.onBehalfOf && <Alert tone="info">You are deciding for {r.onBehalfOf}. This is recorded.</Alert>}
      {override && <Alert tone="warning">{r.progress.approvers[0].name} did not decide in time, so you can step in as HOD. This is recorded as an override and needs a comment.</Alert>}
      {s && <div className="flex flex-wrap items-center gap-3 rounded-control border border-line p-3 text-small"><p className="flex-1">Nobody else is off {fmtRange(s.from, s.to)}.</p><button type="button" className="btn-ghost px-3 py-1.5" onClick={() => { setNeed(''); setComment(`Several people are off on these dates. Could you take ${fmtRange(s.from, s.to)} instead? You can edit your request to change the dates.`); }}>Suggest these dates</button></div>}
      <Field label="Comment" hint={override ? 'Required.' : 'Required to reject or to ask a question.'} error={need}>
        {(f) => <textarea {...f} rows={3} className="field" maxLength={500} value={comment} onChange={(e) => { setComment(e.target.value); setNeed(''); }} />}
      </Field>
      {error && <Alert>{error.message}</Alert>}
      <div className="flex flex-wrap gap-3">
        <button className="btn-success" disabled={!!busy} onClick={() => decide('APPROVE')}>{busy === 'APPROVE' ? 'Approving…' : toHod && !override ? 'Approve and send to HOD' : 'Approve'}</button>
        <button className="btn-ghost" disabled={!!busy} onClick={() => decide('REQUEST_INFO')}>{busy === 'REQUEST_INFO' ? 'Sending…' : 'Ask a question'}</button>
        <button className="btn-danger" disabled={!!busy} onClick={() => decide('REJECT')}>{busy === 'REJECT' ? 'Rejecting…' : 'Reject'}</button>
      </div>
    </section>
  );
}
