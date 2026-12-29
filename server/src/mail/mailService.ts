import { Resend } from 'resend';
import { isDemoAddress } from '../domain/demo.js';
import { renderEmail, type EmailContent } from './template.js';

let client: Resend | null = null;

export type EmailStatus = 'SENT' | 'FAILED' | 'PREVIEW' | 'NOT_CONFIGURED';

export function appUrl(path = '') {
  const base = process.env.APP_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:5173');
  return base.replace(/\/$/, '') + path;
}

/**
 * Never throws: an email failure must not fail the leave action itself.
 * Demo addresses cannot receive mail, so they get a preview in the notification centre instead.
 */
export async function sendEmail(to: string, subject: string, content: EmailContent): Promise<EmailStatus> {
  if (isDemoAddress(to)) return 'PREVIEW';
  const key = process.env.RESEND_API_KEY;
  if (!key || process.env.NODE_ENV === 'test') return 'NOT_CONFIGURED';
  client ??= new Resend(key);
  try {
    const { error } = await client.emails.send({ from: process.env.EMAIL_FROM ?? 'Vista <onboarding@resend.dev>', to, subject, html: renderEmail(content) });
    if (error) console.error('Resend error:', error.message);
    return error ? 'FAILED' : 'SENT';
  } catch (err) {
    console.error('Email failed:', (err as Error).message);
    return 'FAILED';
  }
}
