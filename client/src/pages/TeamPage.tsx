import { useState } from 'react';
import { send, useAction, useApi, useQuery } from '../lib/api';
import { ago } from '../lib/format';
import type { Person, TeamRequest } from '../lib/types';
import { Alert, Avatar, CopyButton, EmptyState, Icon, Load, PageHeader, PersonLink, Skeleton, toast } from '../components/ui';

/** A person at a glance, with the ways to reach them. */
export function PersonCard({ p, note }: { p: Person; note?: string }) {
  const real = p.email.includes('@');
  return (
    <li className="card flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <Avatar id={p.id} size={42} />
        <div className="min-w-0 flex-1"><p className="font-semibold"><PersonLink id={p.id} name={p.name} /></p><p className="text-tiny text-muted">{[p.jobTitle, p.location].filter(Boolean).join(' · ') || p.department}</p>{note && <p className="text-tiny font-semibold text-warning">{note}</p>}</div>
      </div>
      <p className="break-all text-tiny text-muted">{p.email}</p>
      <div className="mt-auto flex flex-wrap gap-2">
        {real && <><a className="btn-ghost px-3 py-1.5" href={`mailto:${p.email}`}><Icon name="mail" size={15} />Email</a><CopyButton text={p.email} label="Copy" /></>}
        {p.phone && <a className="btn-ghost px-3 py-1.5" href={`tel:${p.phone}`}><Icon name="phone" size={15} />Call</a>}
      </div>
    </li>
  );
}

export function TeamPage() {
  const requests = useQuery<TeamRequest[]>('/team/requests');
  const members = useQuery<Person[]>('/team/members');
  return (
    <>
      <PageHeader title="My team" />
      <section className="mb-10">
        <h3 className="mb-3">Asking to join{requests.data?.length ? ` (${requests.data.length})` : ''}</h3>
        <Load query={requests} skeleton={<Skeleton blocks={['h-16']} />}>{(list) => (list.length === 0 ? <p className="card px-5 py-4 text-small text-muted">Nobody is waiting. New sign-ups who choose you show up here.</p> : <ul className="space-y-3">{list.map((r) => <JoinRequest key={r._id} r={r} />)}</ul>)}</Load>
      </section>
      <h3 className="mb-3">Team members</h3>
      <Load query={members} skeleton={<Skeleton blocks={Array(3).fill('h-40')} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" />}>
        {(list) => (list.length === 0 ? <EmptyState title="No team members yet" body="Accept a request to join and the person appears here." /> : <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map((p) => <PersonCard key={p.id} p={p} />)}</ul>)}
      </Load>
    </>
  );
}

function JoinRequest({ r }: { r: TeamRequest }) {
  const api = useApi();
  const { busy, error, run } = useAction();
  const [comment, setComment] = useState('');
  const decide = (decision: 'ACCEPT' | 'REJECT') => run(decision, async () => {
    await api(`/team/requests/${r._id}/decision`, send('POST', { decision, comment }));
    toast(decision === 'ACCEPT' ? `${r.employeeName} is now in your team.` : `${r.employeeName} has been told.`);
  });
  return (
    <li className="card flex flex-wrap items-center gap-4 p-4 sm:p-5">
      <Avatar id={r.employeeId} size={44} />
      <div className="min-w-48 flex-1"><p className="font-semibold">{r.employeeName}</p><p className="text-tiny text-muted">{r.employeeEmail} · {ago(r.createdAt)}</p>{r.message && <p className="mt-1.5 text-small">“{r.message}”</p>}</div>
      <input className="field max-w-56" aria-label={`Comment for ${r.employeeName}`} placeholder="Comment (optional)" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="flex gap-2"><button className="btn-success" disabled={!!busy} onClick={() => decide('ACCEPT')}>{busy === 'ACCEPT' ? 'Adding…' : 'Accept'}</button><button className="btn-danger" disabled={!!busy} onClick={() => decide('REJECT')}>Decline</button></div>
      {error && <div className="w-full"><Alert>{error.message}</Alert></div>}
    </li>
  );
}
