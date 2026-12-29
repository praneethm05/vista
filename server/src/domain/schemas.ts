import { z } from 'zod';
import { LEAVE_TYPE_CODES } from './leaveTypes.js';
import { APPROVER_ACTIONS } from './workflow.js';

const day = z
  .string({ error: 'Please pick a date.' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'That date does not exist.');

const objectId = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid document id.');

const halfDay = z.enum(['FIRST', 'SECOND']).nullable().optional().default(null);

export const createLeaveSchema = z
  .object({
    leaveType: z.enum(LEAVE_TYPE_CODES, { error: 'Please choose a leave type.' }),
    fromDate: day,
    toDate: day,
    reason: z
      .string({ error: 'Please tell us the reason.' })
      .trim()
      .min(3, 'Please add a short reason (at least 3 characters).')
      .max(500, 'Keep the reason under 500 characters.'),
    documentIds: z.array(objectId).max(5, 'You can attach up to 5 documents.').default([]),
    halfDay,
  })
  .refine((v) => !v.halfDay || v.fromDate === v.toDate, { path: ['halfDay'], message: 'Half a day only works for a single date.' })
  .refine((v) => v.toDate >= v.fromDate, {
    path: ['toDate'],
    message: 'The end date must be on or after the start date.',
  });

export const actionSchema = z.object({
  action: z.enum(APPROVER_ACTIONS, { error: 'Choose approve, reject or request info.' }),
  comment: z.string().trim().max(500, 'Keep the comment under 500 characters.').optional().default(''),
  /** The HOD deciding instead of the manager, on an escalated request. */
  override: z.boolean().optional().default(false),
});

export const previewSchema = z.object({
  leaveType: z.enum(LEAVE_TYPE_CODES, { error: 'Please choose a leave type.' }),
  fromDate: day,
  toDate: day,
  halfDay,
  /** When editing: the request being edited, so it does not clash with itself. */
  requestId: objectId.optional(),
});

const text = z.string().trim().max(80).optional().default('');
export const pageSchema = {
  page: z.coerce.number().int().min(1).catch(1),
  pageSize: z.coerce.number().int().min(1).max(100).catch(20),
};

export const approvalQuerySchema = z.object({
  scope: z.enum(['pending', 'all']).catch('pending'),
  q: text,
  status: text,
  type: text,
  team: text,
  from: day.optional().or(z.literal('')),
  to: day.optional().or(z.literal('')),
  sort: z.enum(['urgent', 'newest', 'waiting', 'start']).optional().catch(undefined),
  ...pageSchema,
});

export const bulkSchema = z.object({ ids: z.array(objectId).min(1, 'Choose at least one request.').max(50) });

export const auditQuerySchema = z.object({
  q: text,
  action: text,
  requestId: objectId.optional().or(z.literal('')),
  from: day.optional().or(z.literal('')),
  to: day.optional().or(z.literal('')),
  ...pageSchema,
});

export const respondSchema = z.object({
  comment: z.string().trim().min(3, 'Please add a short reply.').max(500),
  documentIds: z.array(objectId).max(5).default([]),
});

export const listQuerySchema = z.object({
  status: z.string().optional(),
});

export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;
export type ActionInput = z.infer<typeof actionSchema>;
export type RespondInput = z.infer<typeof respondSchema>;
export type PreviewInput = z.infer<typeof previewSchema>;
export type ApprovalQuery = z.infer<typeof approvalQuerySchema>;
export type AuditQuery = z.infer<typeof auditQuerySchema>;
