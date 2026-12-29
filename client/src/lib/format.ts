import type { Role, Status } from './types';

export const STATUS_META: Record<Status, { label: string; short: string; className: string; dot: string }> = {
  PENDING_MANAGER: { label: 'Waiting for manager', short: 'With manager', className: 'bg-warning-tint text-warning', dot: 'bg-warning' },
  PENDING_HOD: { label: 'Waiting for HOD', short: 'With HOD', className: 'bg-brand-tint text-brand', dot: 'bg-brand' },
  INFO_REQUESTED: { label: 'More info needed', short: 'Info needed', className: 'bg-info-tint text-info', dot: 'bg-info' },
  APPROVED: { label: 'Approved', short: 'Approved', className: 'bg-success-tint text-success', dot: 'bg-success' },
  REJECTED: { label: 'Rejected', short: 'Rejected', className: 'bg-danger-tint text-danger', dot: 'bg-danger' },
  CANCELLED: { label: 'Cancelled', short: 'Cancelled', className: 'bg-line/60 text-muted', dot: 'bg-muted' },
  EXPIRED: { label: 'Expired, not decided in time', short: 'Expired', className: 'bg-line/60 text-muted', dot: 'bg-muted' },
};
export const OPEN: Status[] = ['PENDING_MANAGER', 'PENDING_HOD', 'INFO_REQUESTED'];
export const ROLE_LABEL: Record<Role, string> = { EMPLOYEE: 'Employee', MANAGER: 'Manager', ADMIN: 'Admin · HOD', SYSADMIN: 'System admin' };

/** The organisation works in one time zone, so everyone reads the same clock wherever they are. */
export const ORG_ZONE = 'Asia/Kolkata';
const fmt = (o: Intl.DateTimeFormatOptions, timeZone = 'UTC') => new Intl.DateTimeFormat('en-IN', { ...o, timeZone });
const dayF = fmt({ day: 'numeric', month: 'short' });
const dayYearF = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const shortF = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const longF = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthF = fmt({ month: 'long', year: 'numeric' });
const timeF = fmt({ day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }, ORG_ZONE);
const isoF = new Intl.DateTimeFormat('en-CA', { timeZone: ORG_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar days travel as YYYY-MM-DD or a UTC midnight; both read the same here. */
export const isoDay = (v: string) => v.slice(0, 10);
const day = (v: string) => new Date(`${isoDay(v)}T00:00:00Z`);

export const fmtDay = (v: string) => dayF.format(day(v));
export const fmtDayYear = (v: string) => dayYearF.format(day(v));
export const shortDay = (v: string) => shortF.format(day(v));
export const longDay = (v: string) => longF.format(day(v));
export const fmtMonth = (month: string) => monthF.format(day(`${month}-01`));
export const fmtRange = (from: string, to: string) =>
  isoDay(from) === isoDay(to) ? fmtDayYear(from) : from.slice(0, 4) === to.slice(0, 4) ? `${fmtDay(from)} to ${fmtDayYear(to)}` : `${fmtDayYear(from)} to ${fmtDayYear(to)}`;
export const fmtTime = (iso: string) => `${timeF.format(new Date(iso))} IST`;
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const halfDayLabel = (h?: string | null) => (h === 'FIRST' ? 'morning only' : h === 'SECOND' ? 'afternoon only' : '');

export const todayIso = () => isoF.format(new Date());
export const addDays = (iso: string, n: number) => new Date(+day(iso) + n * 86_400_000).toISOString().slice(0, 10);
export const addMonths = (month: string, n: number) => { const d = day(`${month}-01`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 7); };
export const weekdayIndex = (iso: string) => (day(iso).getUTCDay() + 6) % 7; // Monday first
export const daysBetween = (a: string, b: string) => Math.round((+day(b) - +day(a)) / 86_400_000);

export function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return plural(Math.floor(min / 60), 'hour') + ' ago';
  const d = Math.floor(min / 1440);
  return d < 14 ? `${plural(d, 'day')} ago` : fmtDayYear(isoF.format(new Date(iso)));
}
export const waited = (n: number) => (n <= 0 ? 'since today' : `for ${plural(n, 'day')}`);
