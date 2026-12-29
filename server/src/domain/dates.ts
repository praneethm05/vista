const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse "YYYY-MM-DD" as a UTC midnight date, so time zones never shift the day. */
export function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The organisation's time zone. "Today" is the calendar date here, not in UTC. */
export const ORG_TIME_ZONE = process.env.ORG_TIME_ZONE ?? 'Asia/Kolkata';
const orgDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: ORG_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's date in the organisation's time zone (01:30 IST on 7 Nov is 7 Nov, though UTC says 6 Nov). */
export function orgToday(now = new Date()): Date {
  return parseDay(orgDateFmt.format(now));
}

/** @deprecated name kept for older call sites; same as orgToday(). */
export const todayUtc = orgToday;

/** Inclusive count of calendar days: 1 Nov → 5 Nov = 5. Used for the ">3 consecutive days" rule. */
export function calendarDays(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

export const isWeekend = (date: Date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;

/** Days as "YYYY-MM-DD" → holiday name. */
export type HolidayMap = ReadonlyMap<string, string>;
const NO_HOLIDAYS: HolidayMap = new Map();

export interface DayBreakdown {
  calendar: number;
  working: number;
  weekend: number;
  /** Holidays that fall on a weekday: these are what the holiday calendar saves the employee. */
  holidays: { date: string; name: string }[];
  /** Working days per calendar year, so leave over New Year uses each year's own quota. */
  byYear: { year: number; days: number }[];
}

/** The one place that decides which days of a range use leave: Mon–Fri, minus public holidays. */
export function breakdown(from: Date, to: Date, holidays: HolidayMap = NO_HOLIDAYS): DayBreakdown {
  const result: DayBreakdown = { calendar: calendarDays(from, to), working: 0, weekend: 0, holidays: [], byYear: [] };
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const holiday = holidays.get(formatDay(day));
    if (isWeekend(day)) result.weekend++;
    else if (holiday) result.holidays.push({ date: formatDay(day), name: holiday });
    else {
      result.working++;
      const year = day.getUTCFullYear();
      const last = result.byYear.at(-1);
      if (last?.year === year) last.days++;
      else result.byYear.push({ year, days: 1 });
    }
  }
  return result;
}

/** The same breakdown for half a day: only a single working day can be halved. */
export function halved(days: DayBreakdown): DayBreakdown {
  return days.working === 1 && days.calendar === 1 ? { ...days, working: 0.5, byYear: [{ ...days.byYear[0], days: 0.5 }] } : days;
}

/** Inclusive count of working days. This is what gets deducted from the balance. */
export function workingDays(from: Date, to: Date, holidays: HolidayMap = NO_HOLIDAYS): number {
  return breakdown(from, to, holidays).working;
}

/** The date `count` working days after `from` (used for "expected decision by"). */
export function addWorkingDays(from: Date, count: number, holidays: HolidayMap = NO_HOLIDAYS): Date {
  let day = from;
  while (count > 0) {
    day = addDays(day, 1);
    if (!isWeekend(day) && !holidays.has(formatDay(day))) count--;
  }
  return day;
}
