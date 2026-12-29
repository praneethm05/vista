import { fmtTime } from '../lib/format';
import type { Change, TimelineEntry } from '../lib/types';
import { RoleTag } from './ui';

const DOT: Record<string, string> = {
  SUBMITTED: 'bg-brand', EDITED: 'bg-brand', APPROVED_BY_MANAGER: 'bg-success', APPROVED: 'bg-success', REJECTED: 'bg-danger',
  INFO_REQUESTED: 'bg-info', INFO_PROVIDED: 'bg-brand', ESCALATED: 'bg-warning',
};

export function Changes({ changes }: { changes: Change[] }) {
  if (!changes.length) return null;
  return <ul className="mt-1.5 space-y-0.5 text-tiny text-muted">{changes.map((c) => <li key={c.field}><span className="font-medium text-ink">{c.field}:</span> {c.before || 'none'} → {c.after || 'none'}</li>)}</ul>;
}

/** Who did what, when, and what they said. */
export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  return (
    <ol className="relative ml-2 space-y-5 border-l border-line pl-6">
      {entries.map((e) => (
        <li key={e._id} className="relative">
          <span className={`absolute -left-[29px] top-1.5 size-2.5 rounded-full ring-4 ring-surface ${DOT[e.action] ?? 'bg-muted'}`} />
          <p className="text-small font-semibold">{e.label}</p>
          <p className="text-tiny text-muted"><span className="font-medium text-ink">{e.actorName}</span> <RoleTag role={e.actorRole} /> · {fmtTime(e.at)}</p>
          {e.comment && <p className="mt-1.5 rounded-control bg-canvas px-3 py-2 text-small">“{e.comment}”</p>}
          <Changes changes={e.changes} />
        </li>
      ))}
    </ol>
  );
}

/** The approval chain at a glance: Applied, Manager, (HOD), Decision. */
export function ApprovalSteps({ requiresHod, status }: { requiresHod: boolean; status: string }) {
  const steps = ['Applied', 'Manager', ...(requiresHod ? ['HOD'] : []), 'Decision'];
  const done = ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(status);
  const reached = done ? steps.length - 1 : status === 'PENDING_HOD' ? 2 : 1;
  const colour = status === 'REJECTED' ? 'bg-danger' : status === 'CANCELLED' || status === 'EXPIRED' ? 'bg-muted' : 'bg-success';
  return (
    <ol className="flex gap-2" aria-label="Approval progress">
      {steps.map((s, i) => (
        <li key={s} className="flex-1" aria-current={i === reached ? 'step' : undefined}>
          <span className={`mb-1 block h-1.5 rounded-full ${i < reached || done ? colour : i === reached ? 'bg-accent' : 'bg-line'}`} />
          <span className={`text-tiny ${i <= reached ? 'font-semibold text-ink' : 'text-muted'}`}>{s}</span>
        </li>
      ))}
    </ol>
  );
}
