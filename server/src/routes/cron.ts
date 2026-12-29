import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { AppError } from '../domain/errors.js';
import { sendDigests, sweepOverdue } from '../services/lifecycleService.js';
import { resetDemo } from '../services/demoService.js';

/** Called once a day by Vercel Cron (server/vercel.json), which sends CRON_SECRET as a bearer token. */
export const cronRouter = Router();
const hash = (s: string) => createHash('sha256').update(s).digest();

cronRouter.get('/daily', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new AppError('NOT_CONFIGURED', 503, 'CRON_SECRET is not set.');
  if (!timingSafeEqual(hash(req.header('authorization') ?? ''), hash(`Bearer ${secret}`))) {
    throw new AppError('UNAUTHENTICATED', 401, 'Not allowed.');
  }
  const overdue = await sweepOverdue();
  const demo = await resetDemo();
  const digests = await sendDigests();
  console.log('Daily job', { overdue, demo, digests });
  res.json({ overdue, demo, digests });
});
