import type { ReactNode } from 'react';

/** Stands in for Clerk: always signed in, as whoever `/me` says. */
const pass = ({ children }: { children: ReactNode }) => <>{children}</>;
const nothing = () => null;
const getToken = async () => 'token';
export const session = { userId: 'me' };
export const clerk = {
  ClerkProvider: pass, ClerkLoaded: pass, ClerkLoading: nothing, SignedIn: pass, SignedOut: nothing, SignIn: nothing,
  useAuth: () => ({ getToken, userId: session.userId }), useClerk: () => ({ signOut: () => {} }),
};
