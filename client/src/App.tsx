import { Component, lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ClerkLoaded, ClerkLoading, SignedIn, SignedOut, useClerk } from '@clerk/clerk-react';
import { MeProvider, useMe } from './lib/me';
import type { ApiError } from './lib/api';
import type { Permission } from './lib/types';
import { Logo, Shell } from './components/Shell';
import { ErrorState, Missing, Skeleton } from './components/ui';
import { PAGES } from './routes';

const SignInPage = lazy(() => import('./pages/SignInPage').then((m) => ({ default: m.SignInPage })));

/** Same frame as the page in index.html, so the first screen does not move while things load. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="h-16 border-b border-line bg-surface"><div className="mx-auto flex h-full max-w-6xl items-center px-4 sm:px-6"><Logo /></div></header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
const Starting = () => <Frame><Skeleton blocks={['h-12 max-w-60', 'h-32', 'h-80']} className="space-y-6" /></Frame>;

function Home() {
  const { me, can } = useMe();
  if (me.role === 'EMPLOYEE' && !me.managerId) return <PAGES.join.Page />;
  return <Navigate to={can('dashboard.view') ? '/dashboard' : '/leave'} replace />;
}

/** The page exists but this role may not open it: say so, instead of silently going somewhere else. */
function Allow({ if: permission }: { if: Permission }) {
  return useMe().can(permission) ? <Outlet /> : <Missing title="You don’t have access to this page" body="Your role does not include it. If you need it, ask your system admin." />;
}

/** People without a manager have nobody to approve their leave yet. */
function NeedsTeam() {
  const { me } = useMe();
  return me.role === 'EMPLOYEE' && !me.managerId ? <Navigate to="/" replace /> : <Outlet />;
}

function AppRoutes() {
  const P = PAGES;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route element={<PageGuard />}>
          <Route path="/" element={<Home />} />
          <Route element={<Allow if="leave.apply" />}>
            <Route element={<NeedsTeam />}>
              <Route path="/leave" element={<P.leave.Page />} />
              <Route path="/apply" element={<P.apply.Page />} />
              <Route path="/leaves/:id/edit" element={<P.edit.Page />} />
            </Route>
          </Route>
          <Route path="/leaves/:id" element={<P.request.Page />} />
          <Route path="/calendar" element={<P.calendar.Page />} />
          <Route path="/holidays" element={<P.holidays.Page />} />
          <Route path="/notifications" element={<P.notifications.Page />} />
          <Route element={<Allow if="approvals.decide" />}>
            <Route path="/approvals" element={<P.approvals.Page />} />
            <Route path="/approvals/:id" element={<P.approval.Page />} />
          </Route>
          <Route element={<Allow if="dashboard.view" />}>
            <Route path="/dashboard" element={<P.dashboard.Page />} />
            <Route path="/requests" element={<P.requests.Page />} />
          </Route>
          <Route element={<Allow if="team.manage" />}><Route path="/team" element={<P.team.Page />} /></Route>
          <Route element={<Allow if="people.manage" />}><Route path="/people" element={<P.people.Page />} /></Route>
          <Route path="/org" element={<Navigate to="/people?tab=teams" replace />} />
          <Route element={<Allow if="reports.view" />}><Route path="/reports" element={<P.reports.Page />} /></Route>
          <Route element={<Allow if="audit.view" />}><Route path="/audit" element={<P.audit.Page />} /></Route>
          <Route element={<Allow if="policy.manage" />}><Route path="/settings" element={<P.settings.Page />} /></Route>
          <Route path="*" element={<Missing title="This page doesn’t exist" body="The address may be mistyped, or the page has moved." />} />
        </Route>
      </Route>
    </Routes>
  );
}

/** One broken page must not take the whole app down. Going to another page clears it. */
function PageGuard() {
  const { pathname } = useLocation();
  return <Guard key={pathname}><Outlet /></Guard>;
}
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="card mx-auto mt-6 max-w-lg space-y-3 p-8 text-center" role="alert"><h2>This page stopped working</h2><p className="text-small text-muted">Vista may have been updated while you had it open. Reloading usually fixes it.</p><button className="btn-primary" onClick={() => window.location.reload()}>Reload</button></div>;
  }
}

function Unavailable({ error, retry }: { error: ApiError; retry: () => void }) {
  const { signOut } = useClerk();
  if (error.code === 'ACCOUNT_DEACTIVATED') {
    return <div className="card mx-auto max-w-lg space-y-3 p-8 text-center" role="alert"><h2>Your account is deactivated</h2><p className="text-small text-muted">{error.message}</p><button className="btn-ghost" onClick={() => signOut()}>Sign out</button></div>;
  }
  return <ErrorState error={error} onRetry={retry} />;
}

export default function App() {
  return (
    <Suspense fallback={<Starting />}>
      <ClerkLoading><Starting /></ClerkLoading>
      <ClerkLoaded>
        <SignedOut><SignInPage /></SignedOut>
        <SignedIn>
          <MeProvider fallback={<Starting />} error={(error, retry) => <Frame><Unavailable error={error} retry={retry} /></Frame>}><AppRoutes /></MeProvider>
        </SignedIn>
      </ClerkLoaded>
    </Suspense>
  );
}
