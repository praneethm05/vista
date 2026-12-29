import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { addDays, addMonths, fmtMonth, isoDay, longDay, todayIso, weekdayIndex } from '../lib/format';
import { Icon, Input } from './ui';

export interface Marked { from: string; to: string; label: string }
interface Props {
  from: string; to: string; onChange: (from: string, to: string) => void;
  /** Earliest day that can be chosen. */
  min: string; holidays: { date: string; name: string }[]; leave: Marked[]; blocked: Marked[]; single?: boolean; errors?: Record<string, string>;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * A calendar where the first click sets the start and the second the end. It shows weekends, holidays and
 * leave you already have. The two date boxes above do the same job for anyone who prefers typing.
 */
export function DateRangePicker({ from, to, onChange, min, holidays, leave, blocked, single, errors = {} }: Props) {
  const [month, setMonth] = useState((from || todayIso()).slice(0, 7));
  const [picking, setPicking] = useState(false); // the start is set and the next click sets the end
  const [cursor, setCursor] = useState(from || todayIso());
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (from) { setMonth(from.slice(0, 7)); setCursor(from); } }, [from]);
  useEffect(() => { if (moved.current) { moved.current = false; grid.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)?.focus(); } }, [cursor, month]);

  const inside = (list: Marked[], d: string) => list.find((x) => isoDay(x.from) <= d && isoDay(x.to) >= d);
  function pick(d: string) {
    if (d < min) return;
    if (!single && picking && d >= from) { onChange(from, d); setPicking(false); } else { onChange(d, d); setPicking(!single); }
  }
  function onKey(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const next = step ? addDays(cursor, step) : e.key === 'PageUp' ? `${addMonths(month, -1)}-01` : e.key === 'PageDown' ? `${addMonths(month, 1)}-01` : null;
    if (!next) return;
    e.preventDefault();
    moved.current = true;
    setCursor(next);
    setMonth(next.slice(0, 7));
  }

  const first = `${month}-01`;
  const count = Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  const focusable = cursor.startsWith(month) ? cursor : first;
  const cells = [...Array.from({ length: weekdayIndex(first) }, () => null), ...days];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="From" type="date" required value={from} min={min} error={errors.fromDate} onValue={(v) => { setPicking(false); onChange(v, !to || v > to || single ? v : to); }} />
        <Input label="To" type="date" required value={to} min={from || min} disabled={single} error={errors.toDate} onValue={(v) => { setPicking(false); onChange(from || v, v); }} />
      </div>
      <div className="rounded-control border border-line p-3 sm:p-4">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" aria-label="Previous month" className="rounded-control p-2 text-muted hover:bg-brand-tint" onClick={() => setMonth(addMonths(month, -1))}><Icon name="left" /></button>
          <p className="text-small font-semibold" aria-live="polite">{fmtMonth(month)}</p>
          <button type="button" aria-label="Next month" className="rounded-control p-2 text-muted hover:bg-brand-tint" onClick={() => setMonth(addMonths(month, 1))}><Icon name="right" /></button>
        </div>
        <div ref={grid} role="grid" aria-label={`Choose dates, ${fmtMonth(month)}`} onKeyDown={onKey} className="space-y-1">
          <div role="row" className="grid grid-cols-7">{WEEKDAYS.map((w) => <span key={w} role="columnheader" className="py-1 text-center text-tiny text-muted">{w}</span>)}</div>
          {weeks.map((week, i) => (
            <div role="row" key={i} className="grid grid-cols-7">
              {week.map((d, j) => {
                if (!d) return <span key={j} role="gridcell" />;
                const holiday = holidays.find((h) => h.date === d);
                const taken = inside(leave, d);
                const block = inside(blocked, d);
                const weekend = j > 4;
                const chosen = !!from && d >= from && d <= to;
                const edge = d === from || d === to;
                const notes = [weekend && 'weekend', holiday && `holiday, ${holiday.name}`, taken && `you already have leave, ${taken.label}`, block && `planned leave not possible, ${block.label}`].filter(Boolean).join(', ');
                return (
                  <span key={d} role="gridcell" aria-selected={chosen}>
                    <button type="button" data-day={d} tabIndex={d === focusable ? 0 : -1} disabled={d < min} title={notes || undefined} aria-label={`${longDay(d)}${notes ? `, ${notes}` : ''}`} onClick={() => { setCursor(d); pick(d); }}
                      className={`relative grid h-10 w-full place-items-center text-small transition disabled:text-muted/40 ${edge ? 'rounded-control bg-brand font-semibold text-white' : chosen ? 'bg-brand-tint font-semibold text-brand' : `rounded-control enabled:hover:bg-brand-tint ${weekend || holiday ? 'text-muted' : ''}`}`}>
                      {Number(d.slice(8))}
                      <span className="absolute bottom-1 flex gap-0.5" aria-hidden>
                        {holiday && <i className={`size-1.5 rounded-full ${edge ? 'bg-white' : 'bg-info'}`} />}{taken && <i className={`size-1.5 rounded-full ${edge ? 'bg-white' : 'bg-success'}`} />}{block && <i className={`size-1.5 rounded-full ${edge ? 'bg-white' : 'bg-danger'}`} />}
                      </span>
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-tiny text-muted" aria-hidden>
          <li><i className="mr-1.5 inline-block size-1.5 rounded-full bg-info align-middle" />Holiday</li><li><i className="mr-1.5 inline-block size-1.5 rounded-full bg-success align-middle" />Your leave</li>
          {blocked.length > 0 && <li><i className="mr-1.5 inline-block size-1.5 rounded-full bg-danger align-middle" />Not available</li>}
          <li className="ml-auto">{picking && from ? 'Now choose the last day' : 'Choose the first day'}</li>
        </ul>
      </div>
    </div>
  );
}
