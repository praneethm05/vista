/**
 * Starting holiday calendar for India. Admins edit the real calendar in the app; this only fills a year the first time it is needed.
 * Festival dates follow the Government of India gazetted lists for 2026 and 2027.
 * Moon-sighted holidays (Eid, Muharram) are left out on purpose: they are confirmed days before, so an admin adds them.
 */
export interface HolidaySeed {
  date: string;
  name: string;
  /** Work location it applies to; null = everyone. */
  location: string | null;
  optional?: boolean;
}

/** Restricted holidays with a fixed date. Admins add the regional ones their people observe. */
const OPTIONAL: [string, string][] = [['01-14', 'Makar Sankranti'], ['04-14', 'Ambedkar Jayanti'], ['12-24', 'Christmas Eve'], ['12-31', "New Year's Eve"]];

const EVERY_YEAR: [string, string, string | null][] = [
  ['01-01', "New Year's Day", null],
  ['01-26', 'Republic Day', null],
  ['05-01', 'Labour Day', null],
  ['06-02', 'Telangana Formation Day', 'Hyderabad'],
  ['08-15', 'Independence Day', null],
  ['10-02', 'Gandhi Jayanti', null],
  ['11-01', 'Kannada Rajyotsava', 'Bengaluru'],
  ['12-25', 'Christmas Day', null],
];

const FESTIVALS: Record<number, [string, string][]> = {
  2026: [['03-04', 'Holi'], ['04-03', 'Good Friday'], ['10-20', 'Dussehra'], ['11-08', 'Diwali']],
  2027: [['03-23', 'Holi'], ['03-26', 'Good Friday'], ['10-09', 'Dussehra'], ['10-29', 'Diwali']],
};

export function defaultHolidays(year: number): HolidaySeed[] {
  return [
    ...EVERY_YEAR.map(([day, name, location]) => ({ date: `${year}-${day}`, name, location })),
    ...(FESTIVALS[year] ?? []).map(([day, name]) => ({ date: `${year}-${day}`, name, location: null })),
    ...OPTIONAL.map(([day, name]) => ({ date: `${year}-${day}`, name, location: null, optional: true })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}
