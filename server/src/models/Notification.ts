import { Schema, model } from 'mongoose';

/** One item in a person's notification centre, plus what happened to the email version of it. */
const notificationSchema = new Schema({
  userId: { type: String, required: true },
  kind: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  link: { type: String, default: '' },
  readAt: { type: Date, default: null },
  email: {
    status: { type: String, enum: ['SENT', 'FAILED', 'PREVIEW', 'OFF', 'NOT_CONFIGURED', 'NONE'], default: 'NONE' },
    subject: { type: String, default: '' },
    /** What the email says, kept so demo accounts can open a preview. */
    content: { type: Schema.Types.Mixed, default: null },
  },
  createdAt: { type: Date, default: () => new Date() },
});
notificationSchema.index({ userId: 1, createdAt: -1 });
// Old notifications clean themselves up; the audit log keeps the permanent record.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 * 86_400 });

export const Notification = model('Notification', notificationSchema);
