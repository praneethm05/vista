import { useAuth } from '@clerk/clerk-react';
import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;
  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A sleeping server answers with these while it starts, so reading again is safe and usually works. */
const STARTING = [502, 503, 504];
const RETRY_AFTER = [700, 2000];

// ── Cache ────────────────────────────────────────────────────────────────────
// Pages show the last answer at once and check for a newer one in the background.
const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
const mounted = new Set<() => void>();
let owner: string | null = null;

/** Cached answers belong to one person. Anyone else signing in on this browser starts empty. */
export function cacheFor(userId: string | null) {
  if (owner === userId) return;
  owner = userId;
  cache.clear();
  inflight.clear();
}

/** Something changed: every visible list asks again. */
export function refreshAll() {
  inflight.clear();
  mounted.forEach((reload) => reload());
}

/** These only calculate or are handled by the caller, so they do not refresh the page. */
const QUIET = /\/(preview|simulate|check|read)$|^\/documents$/;

/** fetch wrapper that attaches the Clerk session token and unwraps our { error } shape. */
export function useApi() {
  const { getToken } = useAuth();
  return useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const reading = !init.method || init.method === 'GET';
    for (let attempt = 0; ; attempt++) {
      const last = !reading || attempt >= RETRY_AFTER.length;
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${await getToken()}`);
      if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
      let res: Response;
      try {
        res = await fetch(`/api${path}`, { ...init, headers });
      } catch {
        if (last) throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
        await wait(RETRY_AFTER[attempt]);
        continue;
      }
      if (!last && STARTING.includes(res.status)) { await wait(RETRY_AFTER[attempt]); continue; }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? 'Something went wrong.', body?.error?.fields);
      }
      const type = res.headers.get('content-type') ?? '';
      const result = await (type.includes('json') ? res.json() : res.blob());
      if (!reading && !QUIET.test(path)) refreshAll();
      return result as T;
    }
  }, [getToken]);
}

export type Api = ReturnType<typeof useApi>;
export const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

function load<T>(api: Api, path: string): Promise<T> {
  const running = inflight.get(path);
  if (running) return running as Promise<T>;
  const mine = owner;
  const p = api<T>(path).then((d) => { if (owner === mine) cache.set(path, d); return d; }).finally(() => { if (inflight.get(path) === p) inflight.delete(path); });
  inflight.set(path, p);
  return p;
}

/** Fetch something before it is needed, e.g. when the pointer reaches a link. */
export function usePrefetch() {
  const api = useApi();
  return useCallback((paths: string[]) => { for (const p of paths) if (!cache.has(p)) load(api, p).catch(() => {}); }, [api]);
}

export interface Query<T> { data: T | null; error: ApiError | null; loading: boolean; reload: () => void }

/** Load data with loading / error / reload. `keep` holds the previous list while filters change. */
export function useQuery<T>(path: string | null, { keep = false } = {}): Query<T> {
  const api = useApi();
  const [state, setState] = useState<{ path: string | null; data: T | null; error: ApiError | null }>({ path: null, data: null, error: null });
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setLoading(true);
    load<T>(api, path)
      .then((data) => { if (alive) setState({ path, data, error: null }); })
      .catch((error) => { if (alive) setState((s) => ({ path, data: s.path === path ? s.data : null, error: error as ApiError })); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [api, path, tick]);
  useEffect(() => { mounted.add(reload); return () => { mounted.delete(reload); }; }, [reload]);
  const current = state.path === path;
  const cached = path ? (cache.get(path) as T | undefined) : undefined;
  return { data: (current ? state.data : null) ?? cached ?? (keep ? state.data : null), error: current ? state.error : null, loading, reload };
}

/** One button's worth of work: busy name, error, and field messages. */
export function useAction() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(async <T,>(name: string, work: () => Promise<T>): Promise<T | undefined> => {
    setBusy(name);
    setError(null);
    try {
      return await work();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', (e as Error).message));
      return undefined;
    } finally {
      setBusy('');
    }
  }, []);
  return { busy, error, fields: error?.fields ?? {}, run, clear: () => setError(null) };
}

export function download(content: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
