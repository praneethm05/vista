import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import { cacheFor, usePrefetch, useQuery } from '../lib/api';
import { ROLE_LABEL } from '../lib/format';
import { useMe } from '../lib/me';
import { usePanel } from '../lib/nav';
import { preload } from '../routes';
import type { Inbox, Me } from '../lib/types';
import { Avatar, Icon, Skeleton, Toaster } from './ui';
import { Panels } from './Panels';

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="9" fill={light ? '#fff' : '#5c0fd9'} />
        <path d="M8 10l8 13 8-13" stroke="#ff6300" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className={`font-display text-[1.6rem] uppercase ${light ? 'text-white' : 'text-ink'}`}>Vista</span>
    </span>
  );
}

interface NavItem { to: string; label: string; data?: string[] }
/** Most used first. What does not fit goes under More. */
export function navLinks(me: Pick<Me, 'permissions' | 'managerId' | 'role'>): NavItem[] {
  const can = (p: string) => (me.permissions as string[]).includes(p);
  const calendar = { to: '/calendar', label: 'Calendar' };
  const holidays = { to: '/holidays', label: 'Holidays' };
  if (me.role === 'EMPLOYEE' && !me.managerId) return [{ to: '/', label: 'Join a team' }, holidays];
  return [
    ...(can('dashboard.view') ? [{ to: '/dashboard', label: 'Dashboard', data: ['/stats'] }] : []),
    ...(can('approvals.decide') ? [{ to: '/approvals', label: 'Approvals', data: ['/approvals?scope=pending&page=1'] }] : []),
    ...(can('leave.apply') ? [{ to: '/leave', label: 'My leave', data: ['/leaves/mine'] }] : []),
    calendar,
    ...(can('people.manage') ? [{ to: '/people', label: 'People' }] : can('team.manage') ? [{ to: '/team', label: 'My team', data: ['/team/members'] }] : []),
    ...(can('reports.view') ? [{ to: '/reports', label: 'Month end' }] : []),
    ...(can('policy.manage') ? [{ to: '/settings', label: 'Leave policy', data: ['/settings'] }] : []),
    holidays,
    ...(can('audit.view') ? [{ to: '/audit', label: 'Audit log' }] : []),
  ];
}

const pill = ({ isActive }: { isActive: boolean }) => `whitespace-nowrap rounded-full px-3.5 py-2 text-small font-semibold transition ${isActive ? 'bg-brand text-white' : 'text-muted hover:bg-brand-tint hover:text-brand'}`;

/** A small menu that closes on Esc, on a click elsewhere and after choosing something. */
function Menu({ label, children, className = '', up = false }: { label: React.ReactNode; children: React.ReactNode; className?: string; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={className}>{label}</button>
      {open && <div className={`absolute right-0 z-30 min-w-48 rounded-card border border-line bg-surface p-2 shadow-card ${up ? 'bottom-full mb-3' : 'top-full mt-2'}`}>{children}</div>}
    </div>
  );
}

function Bell() {
  const inbox = useQuery<Inbox>('/notifications');
  const { reload } = inbox;
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60_000);
    return () => clearInterval(t);
  }, [reload]);
  const n = inbox.data?.unread ?? 0;
  return (
    <Link to="/notifications" aria-label={n ? `Notifications, ${n} unread` : 'Notifications'} className="relative rounded-control p-2 text-muted transition hover:bg-brand-tint hover:text-brand">
      <Icon name="bell" size={21} />
      {n > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent px-1 text-[0.6875rem] font-bold text-white">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

/** A new page starts at its top. Back and Forward keep the place the browser remembers. */
function useScrollTop() {
  const { pathname } = useLocation();
  const how = useNavigationType();
  useEffect(() => { if (how !== 'POP') window.scrollTo(0, 0); }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function Shell() {
  useScrollTop();
  const { me } = useMe();
  const { signOut } = useClerk();
  const prefetch = usePrefetch();
  const { open } = usePanel();
  const links = navLinks(me);
  const warm = (l: NavItem) => ({ onPointerEnter: () => { preload(l.to); prefetch(l.data ?? []); }, onFocus: () => preload(l.to) });
  const items = (list: NavItem[]) => list.map((l) => <NavLink key={l.to} to={l.to} className={pill} {...warm(l)}>{l.label}</NavLink>);
  const more = (list: NavItem[], up = false) => list.length > 0 && <Menu up={up} className={pill({ isActive: false }) + ' inline-flex items-center gap-1'} label={<>More<Icon name="down" size={14} /></>}><div className="flex flex-col gap-0.5">{items(list)}</div></Menu>;
  // The other pages load quietly once this one has settled, so moving between them is instant.
  const paths = links.map((l) => l.to).join();
  useEffect(() => { const t = setTimeout(() => paths.split(',').forEach(preload), 1500); return () => clearTimeout(t); }, [paths]);

  return (
    <div className="min-h-dvh pb-24 lg:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-control focus:bg-ink focus:px-4 focus:py-2 focus:text-white">Skip to content</a>
      {me.demo && <p className="bg-ink px-4 py-1.5 text-center text-tiny font-medium text-white">Shared demo. Try any leave action; everything resets every night.</p>}
      <header className="no-print sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-5 px-4 sm:px-6">
          <Link to="/" aria-label="Vista, go to start"><Logo /></Link>
          <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex">{items(links.slice(0, 6))}{more(links.slice(6))}</nav>
          <div className="ml-auto flex items-center gap-2">
            <Bell />
            <Menu className="flex items-center gap-2 rounded-full p-0.5 transition hover:bg-brand-tint" label={<><Avatar id={me.id} /><span className="sr-only">Account menu for {me.name}</span></>}>
              <div className="border-b border-line px-3 pb-3 pt-1"><p className="whitespace-nowrap text-small font-semibold">{me.name}</p><p className="whitespace-nowrap text-tiny text-muted">{ROLE_LABEL[me.role]} · <span className="data">{me.employeeCode}</span></p></div>
              <div className="flex flex-col gap-0.5 pt-2 text-small font-semibold text-muted">
                <button className="rounded-control px-3 py-2 text-left hover:bg-brand-tint hover:text-brand" onClick={() => open(`person:${me.id}`)}>My profile</button>
                <Link className="rounded-control px-3 py-2 hover:bg-brand-tint hover:text-brand" to="/notifications?tab=settings">Email settings</Link>
                <button className="rounded-control px-3 py-2 text-left hover:bg-brand-tint hover:text-brand" onClick={() => { cacheFor(null); signOut(); }}>Sign out</button>
              </div>
            </Menu>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8 outline-none sm:px-6">
        <Suspense fallback={<Skeleton blocks={['h-12 max-w-60', 'h-32', 'h-80']} className="space-y-6" />}><Outlet /></Suspense>
      </main>
      <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-line bg-surface px-1 py-2 lg:hidden">{items(links.slice(0, links.length > 4 ? 3 : 4))}{more(links.slice(links.length > 4 ? 3 : 4), true)}</nav>
      <Panels />
      <Toaster />
    </div>
  );
}
