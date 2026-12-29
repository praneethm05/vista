import { Schema, model } from 'mongoose';
import { AppError } from '../domain/errors.js';

/**
 * A tiny distributed lock in MongoDB: inserting the same _id twice fails (unique key),
 * so only one request per key gets through, across every server instance.
 * expireAt + TTL index clears a lock left behind by a crashed request.
 */
const lockSchema = new Schema({ _id: String, expireAt: { type: Date, expires: 0 } });
const Lock = model('Lock', lockSchema);

const ATTEMPTS = 10;
const WAIT_MS = 120;

/** Waits about a second for its turn, so two people acting at once don't get an error for no reason. */
export async function withLock<T>(key: string, fn: () => Promise<T>, holdMs = 10_000): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      await Lock.create({ _id: key, expireAt: new Date(Date.now() + holdMs) });
      break;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      if (attempt === ATTEMPTS) throw new AppError('IN_PROGRESS', 409, 'This is being updated right now. Please try again in a moment.');
      await new Promise((r) => setTimeout(r, WAIT_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await Lock.deleteOne({ _id: key });
  }
}

/** Everything that touches one employee's leave takes this lock, so their balance can't be spent twice. */
export const withEmployeeLock = <T>(employeeId: string, fn: () => Promise<T>) => withLock(`employee:${employeeId}`, fn);
