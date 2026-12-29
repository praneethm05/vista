import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { download, send, useAction, useApi, useQuery } from '../lib/api';
import { OPEN, addDays, daysBetween, fmtDayYear, fmtRange, fmtTime, halfDayLabel, isoDay, plural, todayIso } from '../lib/format';
import { useMe } from '../lib/me';
import type { Detail, DocMeta, Handover, LeaveRequest, LeaveTypes } from '../lib/types';
import { Alert, Confirm, CopyButton, DatesLink, Field, Load, PageHeader, Select, Skeleton, StatusBadge, toast } from '../components/ui';
import { ApprovalSteps, Timeline } from '../components/Timeline';
import { DocumentList, DocumentUpload } from '../components/Documents';
import { NextStep } from '../components/Panels';

export const DetailSkeleton = () => <Skeleton blocks={['h-[30rem]', 'h-80']} className="grid gap-6 lg:grid-cols-[1.4fr_1fr]" />;

export function RequestDetail() {
  const { id } = useParams();
  const { me, typeLabel } = useMe();
  const query = useQuery<Detail>(`/leaves/${id}`);
  const rules = useQuery<LeaveTypes>('/leave-types');
  return (
    <Load query={query} skeleton={<DetailSkeleton />}>
      {({ request: r, timeline, documents }) => {
        if (r.employeeId !== me.id) return <Navigate to={`/approvals/${r._id}`} replace />;
        const question = r.status === 'INFO_REQUESTED' ? [...timeline].reverse().find((t) => t.action === 'INFO_REQUESTED') : undefined;
        return (
          <>
            <PageHeader title={typeLabel(r.leaveType)} back={{ to: '/leave', label: 'My leave' }} />
            <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
              <div className="space-y-6">
                <section className="card space-y-6 p-5 sm:p-7">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><DatesLink from={r.fromDate} to={r.toDate} className="text-subtitle font-semibold" /><p className="mt-1 text-small text-muted">{r.halfDay ? `Half a day, ${halfDayLabel(r.halfDay)}` : `${plural(r.workingDays, 'working day')} · ${plural(r.calendarDays, 'calendar day')}`}{r.holidays?.length ? ` · not counted: ${r.holidays.map((h) => h.name).join(', ')}` : ''}</p></div>
                    <StatusBadge status={r.status} />
                  </div>
                  <ApprovalSteps requiresHod={r.requiresHod} status={r.status} />
                  <div className="rounded-card bg-canvas p-4"><NextStep request={r} /></div>
                  <Actions r={r} notice={rules.data?.cancelNoticeDays} />
                  {question && <Answer r={r} question={question.comment} by={question.actorName} />}
                  <div><p className="label">Reason</p><p>{r.reason}</p></div>
                  <div><p className="label">Documents</p><DocumentList docs={documents} /></div>
                </section>
                {[...OPEN, 'APPROVED'].includes(r.status) && isoDay(r.toDate) >= todayIso() && <HandoverCard key={JSON.stringify(r.handover)} r={r} />}
              </div>
              <aside className="card h-fit p-5 sm:p-6"><h3 className="mb-4">Activity</h3><Timeline entries={timeline} /></aside>
            </div>
          </>
        );
      }}
    </Load>
  );
}

function Actions({ r, notice = 2 }: { r: LeaveRequest; notice?: number }) {
  const api = useApi();
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const open = OPEN.includes(r.status);
  const startsIn = daysBetween(todayIso(), r.fromDate);
  const canTakeBack = r.status === 'APPROVED' && startsIn >= notice && startsIn >= 0;
  if (!open && r.status !== 'APPROVED') return <Link className="btn-ghost" to="/apply">Apply again</Link>;
  if (r.status === 'APPROVED' && !canTakeBack) return startsIn >= 0 ? <p className="text-tiny text-muted">This leave starts in less than {plural(notice, 'day')}, so it can no longer be taken back here. Please talk to your manager.</p> : null;
  const waiting = r.status === 'PENDING_MANAGER' || r.status === 'PENDING_HOD';
  const again = r.progress.remindAgainAt;
  const cancel = () => run('cancel', async () => {
    await api(`/leaves/${r._id}/cancel`, send('POST'));
    setAsking(false);
    toast('Done. The days are back in your balance.');
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        {open && <Link className="btn-ghost" to={`/leaves/${r._id}/edit`}>Edit</Link>}
        {waiting && <button className="btn-ghost" disabled={!!busy || !!again} onClick={() => run('remind', async () => { await api(`/leaves/${r._id}/remind`, send('POST')); toast(`Reminder sent to ${r.progress.next?.name}.`); })}>{busy === 'remind' ? 'Sending…' : 'Send a reminder'}</button>}
        <button className="btn-danger" disabled={!!busy} onClick={() => setAsking(true)}>{open ? 'Withdraw' : 'Take back leave'}</button>
      </div>
      {waiting && again && <p className="text-tiny text-muted">Reminder sent. You can send another one after {fmtTime(again)}.</p>}
      {error && !asking && <Alert>{error.message}</Alert>}
      {asking && (
        <Confirm title={open ? 'Withdraw this request?' : 'Take back approved leave?'} action={open ? 'Withdraw' : 'Take back leave'} danger busy={busy === 'cancel'} onConfirm={cancel} onClose={() => setAsking(false)}>
          <p>{fmtRange(r.fromDate, r.toDate)}. {plural(r.workingDays, 'day')} will go back to your balance{open ? '' : ' and your approvers will be told'}. To take leave on these dates later, you would need to apply again.</p>
          {error && <Alert>{error.message}</Alert>}
        </Confirm>
      )}
    </div>
  );
}

function Answer({ r, question, by }: { r: LeaveRequest; question: string; by: string }) {
  const api = useApi();
  const { busy, error, fields, run } = useAction();
  const [reply, setReply] = useState('');
  const [docs, setDocs] = useState<DocMeta[]>([]);
  return (
    <form className="space-y-3 rounded-card border border-info/25 bg-info-tint/60 p-4" onSubmit={(e) => { e.preventDefault(); run('reply', async () => { await api(`/leaves/${r._id}/respond`, send('POST', { comment: reply, documentIds: docs.map((d) => d._id) })); toast('Reply sent.'); }); }}>
      <p className="text-small font-semibold text-info">{by} asked: “{question}”</p>
      <Field label="Your reply" required error={fields.comment}>{(f) => <textarea {...f} className="field" rows={3} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />}</Field>
      <DocumentUpload value={docs} onChange={setDocs} />
      {error && <Alert>{error.message}</Alert>}
      <button className="btn-primary" disabled={!!busy || reply.trim().length < 3}>{busy ? 'Sending…' : 'Send reply'}</button>
    </form>
  );
}

const SUGGESTED = ['Tell the team which work is in progress', 'Share links and files your cover will need', 'Move or hand over meetings', 'Set your out-of-office message'];

/** Who covers, what they need to know, and the messages people usually forget to set up. */
function HandoverCard({ r }: { r: LeaveRequest }) {
  const api = useApi();
  const { me } = useMe();
  const covers = useQuery<{ id: string; name: string }[]>('/leaves/cover-options');
  const { busy, error, run } = useAction();
  const [plan, setPlan] = useState<Pick<Handover, 'coverId' | 'items'>>(r.handover ?? { coverId: '', items: SUGGESTED.map((text) => ({ text, done: false })) });
  const [added, setAdded] = useState('');
  const cover = covers.data?.find((c) => c.id === plan.coverId)?.name;
  const message = `Hi,\n\nI am away ${isoDay(r.fromDate) === isoDay(r.toDate) ? `on ${fmtDayYear(r.fromDate)}` : `from ${fmtRange(r.fromDate, r.toDate)}`} and will reply after I am back.${cover ? ` For anything urgent, please contact ${cover}.` : ''}\n\nThanks,\n${me.name}`;
  const add = () => { if (added.trim()) { setPlan({ ...plan, items: [...plan.items, { text: added.trim(), done: false }] }); setAdded(''); } };
  const ics = () => {
    const d = (s: string) => isoDay(s).replaceAll('-', '');
    const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vista//Leave//EN', 'BEGIN:VEVENT', `UID:${r._id}@vista`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART;VALUE=DATE:${d(r.fromDate)}`, `DTEND;VALUE=DATE:${d(addDays(r.toDate, 1))}`, 'SUMMARY:On leave', 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    download(new Blob([text], { type: 'text/calendar' }), 'leave.ics');
  };
  return (
    <section className="card space-y-5 p-5 sm:p-7">
      <div><h3>Handover</h3><p className="text-small text-muted">Optional. Your cover is told as soon as you save.</p></div>
      <Select label="Who covers for you" value={plan.coverId} onValue={(coverId) => setPlan({ ...plan, coverId })} options={[['', 'Choose a person'], ...(covers.data ?? []).map((c) => [c.id, c.name] as [string, string])]} />
      <fieldset>
        <legend className="label">Checklist</legend>
        <ul className="space-y-1.5">
          {plan.items.map((item, i) => (
            <li key={i} className="flex items-start gap-3 text-small">
              <label className="flex flex-1 cursor-pointer items-start gap-3 py-1"><input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={item.done} onChange={(e) => setPlan({ ...plan, items: plan.items.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)) })} /><span className={item.done ? 'text-muted line-through' : ''}>{item.text}</span></label>
              <button type="button" className="py-1 text-tiny font-semibold text-muted hover:text-danger" aria-label={`Remove: ${item.text}`} onClick={() => setPlan({ ...plan, items: plan.items.filter((_, j) => j !== i) })}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2"><input className="field" aria-label="New checklist item" placeholder="Add something else" maxLength={200} value={added} onChange={(e) => setAdded(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /><button type="button" className="btn-ghost" disabled={!added.trim()} onClick={add}>Add</button></div>
      </fieldset>
      {error && <Alert>{error.message}</Alert>}
      <button className="btn-primary" disabled={!plan.coverId || !!busy} onClick={() => run('save', async () => { await api(`/leaves/${r._id}/handover`, send('PUT', { coverId: plan.coverId, items: plan.items })); toast('Handover saved.'); })}>{busy ? 'Saving…' : 'Save handover'}</button>
      <details className="rounded-control border border-line px-4 py-3 text-small">
        <summary className="cursor-pointer font-semibold">Out-of-office message and calendar entry</summary>
        <p className="mt-3 whitespace-pre-line rounded-control bg-canvas p-3">{message}</p>
        <div className="mt-3 flex flex-wrap gap-2"><CopyButton text={message} label="Copy message" /><button className="btn-ghost px-3 py-1.5" onClick={ics}>Download for my calendar</button></div>
      </details>
    </section>
  );
}
