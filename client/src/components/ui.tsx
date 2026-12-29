import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import type { ApiError, Query } from '../lib/api';
import { STATUS_META, fmtDay, fmtRange, isoDay } from '../lib/format';
import { usePanel } from '../lib/nav';
import type { Status } from '../lib/types';

const AVATAR_BG = ['eee7fa', 'ffefe5', 'e6f4ed', 'e7f1fa', 'fff4e0'];
/** The picture service only ever gets this number, never an email address, name or account id. */
export function avatarKey(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function Avatar({ id, size = 36, className = '' }: { id: string; size?: number; className?: string }) {
  const key = avatarKey(id);
  const src = `https://api.dicebear.com/9.x/notionists/svg?seed=${key}&backgroundColor=${AVATAR_BG[key % AVATAR_BG.length]}`;
  return <img src={src} alt="" width={size} height={size} loading="lazy" className={`shrink-0 rounded-full border border-line bg-brand-tint ${className}`} />;
}

const ICONS = {
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0', close: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', down: 'M6 9l6 6 6-6',
  clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.700 4.700l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1', mail: 'M4 6h16v12H4zM4 7l8 6 8-6', check: 'M5 12l5 5 9-11',
} as const;
export function Icon({ name, size = 18, className = '' }: { name: keyof typeof ICONS; size?: number; className?: string }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}><path d={ICONS[name]} /></svg>;
}

// ── Things you can click to learn more ───────────────────────────────────────

/** A person's name. Opens who they are, how to reach them and when they are off. */
export function PersonLink({ id, name, className = '' }: { id: string | null | undefined; name: string; className?: string }) {
  const { open } = usePanel();
  if (!id) return <span className={className}>{name}</span>;
  return <button type="button" title={`About ${name}`} className={`link relative z-10 ${className}`} onClick={() => open(`person:${id}`)}>{name}</button>;
}

/** Dates. Open who else is off, holidays and coverage on the first day. */
export function DatesLink({ from, to, short = false, className = '' }: { from: string; to?: string; short?: boolean; className?: string }) {
  const { open } = usePanel();
  return <button type="button" title="Who else is off?" className={`link data relative z-10 ${className}`} onClick={() => open(`day:${isoDay(from)}`)}>{to ? fmtRange(from, to) : short ? fmtDay(from) : fmtRange(from, from)}</button>;
}

/** Where a request is. With an id it opens who has it, since when and what happens next. */
export function StatusBadge({ status, short = false, requestId }: { status: Status; short?: boolean; requestId?: string }) {
  const { open } = usePanel();
  const meta = STATUS_META[status];
  const body = <><span className={`size-1.5 rounded-full ${meta.dot}`} />{short ? meta.short : meta.label}</>;
  if (!requestId) return <span className={`chip ${meta.className}`}>{body}</span>;
  return <button type="button" title="What happens next?" className={`chip relative z-10 cursor-pointer transition hover:ring-2 hover:ring-current/30 ${meta.className}`} onClick={() => open(`request:${requestId}`)}>{body}</button>;
}

const ROLE_STYLE: Record<string, { label: string; className: string }> = {
  EMPLOYEE: { label: 'Employee', className: 'border-line text-muted' },
  MANAGER: { label: 'Manager', className: 'border-warning/40 text-warning' },
  ADMIN: { label: 'Admin · HOD', className: 'border-brand/40 text-brand' },
  SYSADMIN: { label: 'System admin', className: 'border-ink/30 text-ink' },
  SYSTEM: { label: 'Automatic', className: 'border-line text-muted' },
};
/** Small outlined role tag, so it is always clear who is who in a workflow. */
export function RoleTag({ role }: { role: string }) {
  const r = ROLE_STYLE[role] ?? ROLE_STYLE.EMPLOYEE;
  return <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-px align-middle text-[0.6875rem] font-semibold leading-4 ${r.className}`}>{r.label}</span>;
}

// ── Loading, empty, error ────────────────────────────────────────────────────

/** Appears only when loading takes unusually long, so people know it is the server and not them. */
function SlowNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t); }, []);
  return <p role="status" className={`mb-3 text-small text-muted ${slow ? '' : 'sr-only'}`}>{slow ? 'Vista was asleep and is starting up. This takes a few seconds the first time.' : 'Loading…'}</p>;
}

/** Grey shapes the size of what is coming, so nothing jumps when it arrives. */
export function Skeleton({ blocks = ['h-20', 'h-20', 'h-20'], className = 'space-y-3' }: { blocks?: string[]; className?: string }) {
  return <div><SlowNotice /><div className={className} aria-hidden>{blocks.map((b, i) => <div key={i} className={`skeleton ${b}`} />)}</div></div>;
}

/** Shows the skeleton, the error or the content of a query. */
export function Load<T>({ query, skeleton, children }: { query: Query<T>; skeleton?: ReactNode; children: (data: T) => ReactNode }) {
  if (query.data !== null) return <>{children(query.data)}</>;
  if (query.error) return <ErrorState error={query.error} onRetry={query.reload} />;
  return <>{skeleton ?? <Skeleton />}</>;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="font-semibold">{title}</p>
      <p className="max-w-sm text-small text-muted">{body}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  if (error.status === 404) return <Missing title="We can’t find this" body="It may have been removed, or it belongs to someone else. Only the people involved can open a leave request." />;
  if (error.code === 'FORBIDDEN') return <Missing title="You don’t have access to this" body="Your role does not include this. If you need it, ask your system admin." />;
  return (
    <div className="card flex flex-col items-start gap-3 border-danger/30 bg-danger-tint/40 p-5" role="alert">
      <p className="font-semibold text-danger">We couldn’t load this</p>
      <p className="text-small text-ink">{error.message}</p>
      {onRetry && <button className="btn-ghost" onClick={onRetry}>Try again</button>}
    </div>
  );
}

/** A dead end with a way out. */
export function Missing({ title, body }: { title: string; body: string }) {
  return (
    <div className="card mx-auto mt-6 max-w-lg space-y-3 p-8 text-center" role="alert">
      <h2>{title}</h2>
      <p className="text-small text-muted">{body}</p>
      <div className="flex flex-wrap justify-center gap-3 pt-2"><Link to="/" className="btn-primary">Go to my start page</Link><Link to="/calendar" className="btn-ghost">Open the calendar</Link></div>
    </div>
  );
}

export function Alert({ tone = 'danger', children }: { tone?: 'danger' | 'info' | 'warning' | 'success'; children: ReactNode }) {
  const tones = {
    danger: 'border-danger/25 bg-danger-tint text-danger', info: 'border-info/25 bg-info-tint text-info',
    warning: 'border-warning/25 bg-warning-tint text-warning', success: 'border-success/25 bg-success-tint text-success',
  };
  return <div className={`rounded-control border px-4 py-3 text-small font-medium ${tones[tone]}`} role={tone === 'danger' ? 'alert' : 'status'}>{children}</div>;
}

export function PageHeader({ title, note, action, back }: { title: string; note?: ReactNode; action?: ReactNode; back?: { to: string; label: string } }) {
  useEffect(() => { document.title = `${title} · Vista`; }, [title]);
  return (
    <div className="mb-6">
      {back && <nav aria-label="Breadcrumb" className="mb-3 flex items-center gap-1.5 text-small text-muted"><Link to={back.to} className="font-semibold text-brand hover:underline">{back.label}</Link><span aria-hidden>/</span><span aria-current="page">{title}</span></nav>}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[2.25rem] sm:text-[2.75rem]">{title}</h1>
          {note && <p className="mt-1.5 text-small text-muted">{note}</p>}
        </div>
        {action}
      </div>
    </div>
  );
}

// ── Forms ────────────────────────────────────────────────────────────────────

export function Field({ label, error, hint, required, children }: { label: string; error?: string; hint?: ReactNode; required?: boolean; children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined; required?: boolean }) => ReactNode }) {
  const id = useId();
  const note = error || hint;
  return (
    <div>
      <label className="label" htmlFor={id}>{label}{required && <span className="text-danger" aria-hidden> *</span>}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined, required })}
      {note && <p id={`${id}-note`} className={`mt-1 text-tiny ${error ? 'font-medium text-danger' : 'text-muted'}`}>{note}</p>}
    </div>
  );
}
type FieldProps = { label: string; error?: string; hint?: ReactNode; onValue: (v: string) => void };
export const Input = ({ label, error, hint, onValue, className = '', ...p }: FieldProps & InputHTMLAttributes<HTMLInputElement>) =>
  <Field label={label} error={error} hint={hint} required={p.required}>{(f) => <input {...p} {...f} className={`field h-11 ${className}`} onChange={(e) => onValue(e.target.value)} />}</Field>;
export const Select = ({ label, error, hint, onValue, options, className = '', ...p }: FieldProps & { options: [value: string, label: string][] } & SelectHTMLAttributes<HTMLSelectElement>) =>
  <Field label={label} error={error} hint={hint} required={p.required}>{(f) => <select {...p} {...f} className={`field h-11 ${className}`} onChange={(e) => onValue(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>;

/** Search box that waits until you stop typing. */
export function Search({ value, onValue, label }: { value: string; onValue: (v: string) => void; label: string }) {
  const [text, setText] = useState(value);
  const latest = useRef(onValue);
  latest.current = onValue;
  useEffect(() => setText(value), [value]);
  useEffect(() => { if (text === value) return; const t = setTimeout(() => latest.current(text), 300); return () => clearTimeout(t); }, [text, value]);
  return <input type="search" className="field h-11 sm:max-w-64" placeholder={label} aria-label={label} value={text} onChange={(e) => setText(e.target.value)} />;
}

export function Tabs({ tabs, value, onChange, label }: { tabs: [value: string, label: ReactNode][]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full overflow-x-auto rounded-full border border-line bg-surface p-1 text-small font-semibold">
      {tabs.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={`whitespace-nowrap rounded-full px-4 py-1.5 transition ${v === value ? 'bg-brand text-white' : 'text-muted hover:text-brand'}`}>{l}</button>)}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages < 2) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-small text-muted">
      <span>{(page - 1) * pageSize + 1} to {Math.min(total, page * pageSize)} of {total}</span>
      <span className="flex gap-2"><button className="btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button><button className="btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button></span>
    </nav>
  );
}

// ── Dialogs. The browser's own <dialog> keeps focus inside and closes on Esc. ─

function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return { ref, onCancel: (e: { preventDefault: () => void }) => { e.preventDefault(); onClose(); }, onClick: (e: { target: unknown }) => { if (e.target === ref.current) onClose(); } };
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const modal = useModal(onClose);
  return (
    <dialog {...modal} aria-label={title} className="m-0 ml-auto h-dvh max-h-none w-full max-w-md bg-surface p-0 shadow-card">
      <div className="flex min-h-full flex-col">
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
          <h2 className="text-subtitle">{title}</h2>
          <button type="button" className="rounded-control p-2 text-muted hover:bg-brand-tint hover:text-brand" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="flex-1 space-y-6 p-5">{children}</div>
      </div>
    </dialog>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const modal = useModal(onClose);
  return <dialog {...modal} aria-label={title} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-card bg-surface p-0 shadow-card"><div className="space-y-4 p-6"><h2>{title}</h2>{children}</div></dialog>;
}

export function Confirm({ title, children, action, danger, busy, onConfirm, onClose, cancel = 'Go back' }: { title: string; children: ReactNode; action: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void; cancel?: string }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="space-y-3 text-small text-muted">{children}</div>
      <div className="flex flex-wrap justify-end gap-3 pt-2">
        <button type="button" className="btn-ghost" onClick={onClose}>{cancel}</button>
        <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} disabled={busy} onClick={onConfirm}>{busy ? 'Working…' : action}</button>
      </div>
    </Dialog>
  );
}

// ── Short confirmations at the bottom of the screen ──────────────────────────

let show: (text: string) => void = () => {};
export const toast = (text: string) => show(text);
export function Toaster() {
  const [text, setText] = useState('');
  useEffect(() => { show = setText; return () => { show = () => {}; }; }, []);
  useEffect(() => { if (!text) return; const t = setTimeout(() => setText(''), 5000); return () => clearTimeout(t); }, [text]);
  return <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 sm:bottom-6">{text && <p className="rounded-control bg-ink px-4 py-3 text-small font-medium text-white shadow-card">{text}</p>}</div>;
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  return <button type="button" className="btn-ghost px-3 py-1.5" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast('Could not copy. Select the text and copy it yourself.'))}><Icon name="copy" size={15} />{label}</button>;
}

export const ReadOnlyNote = () => <Alert tone="info">This is the shared demo, so company settings are read-only here. You can look at everything and try every leave action.</Alert>;

/** Search stays visible; on a phone the other filters open on request so the list is not pushed away. */
export function Filters({ search, active, children }: { search?: ReactNode; active: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card mb-4 flex flex-wrap items-end gap-3 p-4">
      {search}
      <button type="button" className="btn-ghost sm:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide filters' : `Filters${active ? ` (${active})` : ''}`}</button>
      <div className={open ? 'contents' : 'hidden sm:contents'}>{children}</div>
    </div>
  );
}
