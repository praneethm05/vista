import type { CurrentUser } from '../auth/user.js';
import { addDays } from '../domain/dates.js';
import { holidayMap } from './holidayService.js';

/** The next few public holidays for this person's work location, for the dashboards. */
export async function upcomingHolidays(user: CurrentUser, today: Date, limit = 4) {
  const map = await holidayMap(today, addDays(today, 180), user.location);
  const start = today.toISOString().slice(0, 10);
  return [...map].filter(([date]) => date >= start).sort().slice(0, limit).map(([date, name]) => ({ date, name }));
}
