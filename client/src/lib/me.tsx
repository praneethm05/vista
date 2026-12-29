import { createContext, useContext, type ReactNode } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { cacheFor, useQuery, type ApiError } from './api';
import type { Me, Permission } from './types';

const MeContext = createContext<{ me: Me; reload: () => void } | null>(null);

export function MeProvider({ children, fallback, error }: { children: ReactNode; fallback: ReactNode; error: (err: ApiError, retry: () => void) => ReactNode }) {
  const { userId } = useAuth();
  cacheFor(userId ?? null);
  const { data, error: err, reload } = useQuery<Me>('/me');
  // A failed background check must not throw away a page someone is using.
  if (!data) return <>{err ? error(err, reload) : fallback}</>;
  return <MeContext.Provider value={{ me: data, reload }}>{children}</MeContext.Provider>;
}

export function useMe() {
  const ctx = useContext(MeContext);
  if (!ctx) throw new Error('useMe outside MeProvider');
  const can = (p: Permission) => ctx.me.permissions.includes(p);
  const typeLabel = (code: string | null) => (code ? ctx.me.balances.find((b) => b.code === code)?.label ?? 'Leave' : 'Leave');
  return { ...ctx, can, typeLabel };
}
