import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Side panels live in the address (?panel=person:abc), so Back closes them and they can be linked to.
 * Kinds: person:<id>, day:<YYYY-MM-DD>, request:<id>, ledger:<type>:<year>[:<person id>]
 */
export function usePanel() {
  const [params, setParams] = useSearchParams();
  const open = useCallback((panel: string) => setParams((p) => { p.set('panel', panel); return p; }, { preventScrollReset: true }), [setParams]);
  const close = useCallback(() => setParams((p) => { p.delete('panel'); return p; }, { replace: true, preventScrollReset: true }), [setParams]);
  return { panel: params.get('panel'), open, close };
}

/** List filters in the address, so a filtered list can be refreshed, shared and returned to. */
export function useFilters<K extends string>(defaults: Record<K, string>) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, params.get(k) ?? d])) as Record<K, string>;
  const set = useCallback((patch: Partial<Record<K, string>>) => setParams((p) => {
    if (!('page' in patch)) p.delete('page'); // a new filter starts on page one
    for (const [k, v] of Object.entries(patch) as [K, string][]) if (v && v !== defaults[k]) p.set(k, v); else p.delete(k);
    return p;
  }, { replace: true, preventScrollReset: true }), [setParams]); // eslint-disable-line react-hooks/exhaustive-deps
  const clear = useCallback(() => setParams((p) => { Object.keys(defaults).forEach((k) => p.delete(k)); return p; }, { replace: true }), [setParams]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = (Object.keys(defaults) as K[]).filter((k) => values[k] !== defaults[k] && k !== 'page');
  const query = new URLSearchParams(Object.entries(values).filter(([, v]) => v) as [string, string][]).toString();
  return { values, set, clear, active, query };
}
