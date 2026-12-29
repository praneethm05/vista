import { z } from 'zod';
import { Holiday } from '../models/Holiday.js';
import { Settings } from '../models/Settings.js';
import { defaultHolidays } from '../domain/holidays.js';
import { addDays, type HolidayMap } from '../domain/dates.js';
import { AppError } from '../domain/errors.js';
import type { CurrentUser } from '../auth/user.js';
import { record } from './auditService.js';

const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 30_000;
type Row = { _id: unknown; date: string; name: string; location?: string | null; optional?: boolean };
const cache = new Map<number, { rows: Row[]; until: number }>();

/** A year's holidays. The first time a year is needed it starts from the India defaults. */
export async function holidaysOf(year: number): Promise<Row[]> {
  const hit = cache.get(year);
  if (hit && hit.until > Date.now()) return hit.rows;
  const settings = await Settings.findById('org').select('holidayYears').lean();
  if (!settings?.holidayYears?.includes(year)) {
    await Holiday.bulkWrite(
      defaultHolidays(year).map((h) => ({ updateOne: { filter: { date: h.date, location: h.location }, update: { $setOnInsert: h }, upsert: true } })),
      { ordered: false },
    ).catch((err) => { if (err.code !== 11000) throw err; }); // another request added them at the same moment
    await Settings.updateOne({ _id: 'org' }, { $addToSet: { holidayYears: year } }, { upsert: true }).catch((err) => { if (err.code !== 11000) throw err; });
  }
  const rows = (await Holiday.find({ date: { $regex: `^${year}-` } }).select('date name location optional').sort({ date: 1 }).lean()) as Row[];
  cache.set(year, { rows, until: Date.now() + CACHE_MS });
  return rows;
}

/** Holidays for someone at this work location, as the map the date maths uses. */
export async function holidayMap(from: Date, to: Date, location?: string | null): Promise<HolidayMap> {
  const map = new Map<string, string>();
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
    for (const h of await holidaysOf(y)) if (!h.optional && (!h.location || h.location === location)) map.set(h.date, h.name);
  }
  return map;
}

/** Restricted holidays this person may choose from. */
export async function optionalHolidays(from: Date, to: Date, location?: string | null) {
  const list: { date: string; name: string }[] = [];
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
    for (const h of await holidaysOf(y)) if (h.optional && (!h.location || h.location === location)) list.push({ date: h.date, name: h.name });
  }
  return list;
}

/** Company-wide holidays around a date; used for "expected decision by". */
export const upcomingHolidayMap = (from: Date) => holidayMap(from, addDays(from, 60));

export const holidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.').refine((v) => !Number.isNaN(Date.parse(v)), 'That date does not exist.'),
  name: z.string().trim().min(2, 'Give the holiday a name.').max(60),
  location: z.string().trim().max(60).nullable().default(null).transform((v) => v || null),
  optional: z.boolean().default(false),
});
type HolidayInput = z.infer<typeof holidaySchema>;

const duplicate = (err: unknown) =>
  (err as { code?: number }).code === 11000 ? new AppError('HOLIDAY_EXISTS', 409, 'There is already a holiday on that date for that location.', { date: 'Already a holiday' }) : err;
const view = (h: Row) => ({ date: h.date, name: h.name, location: h.location ?? null, optional: !!h.optional });

export async function addHoliday(actor: CurrentUser, input: HolidayInput) {
  await holidaysOf(Number(input.date.slice(0, 4))); // defaults first, so a duplicate is caught
  const created = await Holiday.create(input).catch((err) => { throw duplicate(err); });
  cache.clear();
  await record(actor, { action: 'HOLIDAY_ADDED', meta: { target: input.name, before: {}, after: input } });
  return created.toObject();
}

export async function editHoliday(actor: CurrentUser, id: string, input: HolidayInput) {
  const before = await Holiday.findById(id).lean().catch(() => null);
  if (!before) throw new AppError('NOT_FOUND', 404, 'Holiday not found.');
  await Holiday.updateOne({ _id: id }, { $set: input }).catch((err) => { throw duplicate(err); });
  cache.clear();
  await record(actor, { action: 'HOLIDAY_CHANGED', meta: { target: input.name, before: view(before), after: input } });
  return { ...before, ...input };
}

export async function removeHoliday(actor: CurrentUser, id: string) {
  const gone = await Holiday.findByIdAndDelete(id).lean().catch(() => null);
  if (!gone) throw new AppError('NOT_FOUND', 404, 'Holiday not found.');
  cache.clear();
  await record(actor, { action: 'HOLIDAY_REMOVED', meta: { target: gone.name, before: view(gone), after: {} } });
  return { ok: true };
}
