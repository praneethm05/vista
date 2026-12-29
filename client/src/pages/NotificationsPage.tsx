import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { refreshAll, send, useAction, useApi, useQuery } from '../lib/api';
import { ago } from '../lib/format';
import { useMe } from '../lib/me';
import { useFilters } from '../lib/nav';
import type { Inbox, Notice } from '../lib/types';
import { Alert, Dialog, EmptyState, Load, PageHeader, Tabs, toast } from '../components/ui';

const EMAIL = { SENT: 'Also sent by email', FAILED: 'The email could not be delivered', PREVIEW: '', OFF: 'Email switched off', NOT_CONFIGURED: '', NONE: '' };

export function NotificationsPage() {
  const { values: v, set } = useFilters({ tab: 'inbox' });
  return <><PageHeader title="Notifications" action={<Tabs label="Section" value={v.tab} onChange={(tab) => set({ tab })} tabs={[['inbox', 'Inbox'], ['settings', 'Email settings']]} />} />{v.tab === 'settings' ? <Preferences /> : <InboxList />}</>;
}

function InboxList() {
  const api = useApi();
  const navigate = useNavigate();
  const inbox = useQuery<Inbox>('/notifications');
  const [mail, setMail] = useState<string | null>(null);
  const read = (ids?: string[]) => api('/notifications/read', send('POST', ids ? { ids } : {})).then(refreshAll, () => {});
  const go = (n: Notice) => { if (!n.readAt) read([n._id]); if (n.link) navigate(n.link); };
  return (
    <Load query={inbox}>
      {({ items, unread }) => (items.length === 0 ? <EmptyState title="Nothing yet" body="You will hear here when something happens with your leave or your team." /> : (
        <>
          <div className="mb-3 flex items-center justify-between text-small text-muted"><span>{unread ? `${unread} unread` : 'All read'}</span>{unread > 0 && <button className="font-semibold text-brand hover:underline" onClick={() => read()}>Mark all as read</button>}</div>
          <ul className="card divide-y divide-line">
            {items.map((n) => (
              <li key={n._id} className={`flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-4 text-small ${n.readAt ? '' : 'bg-brand-tint/40'}`}>
                <span className={`mt-1.5 size-2 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-accent'}`}>{!n.readAt && <span className="sr-only">Unread</span>}</span>
                <div className="min-w-56 flex-1"><button className="text-left font-semibold hover:text-brand hover:underline" onClick={() => go(n)}>{n.title}</button><p className="text-muted">{n.body}</p>{EMAIL[n.email.status] && <p className="mt-1 text-tiny text-muted">{EMAIL[n.email.status]}</p>}</div>
                <div className="text-right text-tiny text-muted"><p>{ago(n.createdAt)}</p>{n.email.status === 'PREVIEW' && <button className="mt-1 font-semibold text-brand hover:underline" onClick={() => setMail(n._id)}>See the email</button>}</div>
              </li>
            ))}
          </ul>
          {mail && <EmailPreview id={mail} onClose={() => setMail(null)} />}
        </>
      ))}
    </Load>
  );
}

function EmailPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery<{ subject: string; html: string }>(`/notifications/${id}/email`);
  return (
    <Dialog title="Email preview" onClose={onClose}>
      <Load query={q}>{(m) => <><p className="text-small text-muted">Demo accounts never send email. A real account would get this:</p><p className="text-small font-semibold">{m.subject}</p><iframe title="Email" sandbox="" srcDoc={m.html} className="h-96 w-full rounded-control border border-line bg-white" /></>}</Load>
      <button className="btn-ghost" onClick={onClose}>Close</button>
    </Dialog>
  );
}

function Preferences() {
  const api = useApi();
  const { me } = useMe();
  const prefs = useQuery<{ key: string; label: string; email: boolean }[]>('/notifications/preferences');
  const { busy, error, run } = useAction();
  return (
    <Load query={prefs}>
      {(rows) => (
        <section className="card max-w-xl space-y-4 p-5 sm:p-6">
          <p className="text-small text-muted">Everything always appears in your inbox here. Choose what you also want by email{me.email.includes('@') ? ` at ${me.email}` : ''}.</p>
          <ul className="divide-y divide-line">{rows.map((p) => <li key={p.key}><label className="flex cursor-pointer items-center justify-between gap-4 py-3 text-small"><span>{p.label}</span><input type="checkbox" className="size-5 accent-brand" checked={p.email} disabled={!!busy} onChange={(e) => { const email = e.target.checked; run('save', async () => { await api('/notifications/preferences', send('PATCH', { [p.key]: email })); toast('Saved.'); }); }} /></label></li>)}</ul>
          {error && <Alert>{error.message}</Alert>}
        </section>
      )}
    </Load>
  );
}
