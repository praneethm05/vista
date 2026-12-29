import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../domain/errors.js';
import { demoWritesAllowed, hideRealEmails, isDemoAddress } from '../domain/demo.js';

/** Put on every route that changes something for the whole company. */
export function blockDemoWrites(req: Request, _res: Response, next: NextFunction) {
  if (isDemoAddress(req.user?.email) && !demoWritesAllowed()) {
    throw new AppError('DEMO_READ_ONLY', 403, 'This is the public demo, so company settings are read-only. Leave requests and approvals work as normal and reset every night.');
  }
  next();
}

/** One place that keeps real people's email addresses out of every response a demo account gets. */
export function hideEmailsFromDemo(req: Request, res: Response, next: NextFunction) {
  if (isDemoAddress(req.user?.email)) {
    res.json = (body: unknown) => res.type('application/json').send(hideRealEmails(JSON.stringify(body ?? null)));
  }
  next();
}
