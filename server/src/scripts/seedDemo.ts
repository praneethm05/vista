/**
 * Creates the four demo logins for evaluators (idempotent: safe to run again).
 *   Admin    → second-level (HOD) approver, audit log, all users
 *   Manager  → approves their team, accepts join requests
 *   Employee → already in the manager's team
 * Usage: npm run seed   (needs Password sign-in enabled in Clerk)
 * Emails use Clerk's `+clerk_test` sub-address: in dev instances any verification code is 424242, no email is sent.
 */
import mongoose from 'mongoose';
import { createClerkClient } from '@clerk/express';
import { DEMO_LOGINS, demoEmail, demoProfile } from '../domain/demo.js';
import { User } from '../models/User.js';

const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'Vista#Leave-2026!';

const DEMO = DEMO_LOGINS.map((d) => ({ ...d, email: demoEmail(d.key) }));

async function ensureClerkUser(d: (typeof DEMO)[number]) {
  const { data } = await clerk.users.getUserList({ emailAddress: [d.email] });
  if (data[0]) {
    await clerk.users.updateUser(data[0].id, { password: DEMO_PASSWORD, skipPasswordChecks: true });
    return data[0].id;
  }
  const created = await clerk.users.createUser({
    emailAddress: [d.email],
    password: DEMO_PASSWORD,
    firstName: d.firstName,
    lastName: d.lastName,
    skipPasswordChecks: true,
  });
  return created.id;
}

await mongoose.connect(process.env.MONGODB_URI!, { dbName: 'vista' });

// Remove the first-generation demo users (plain @vista-demo.com addresses could not receive codes).
for (const old of ['admin@vista-demo.com', 'manager@vista-demo.com', 'employee@vista-demo.com']) {
  const { data } = await clerk.users.getUserList({ emailAddress: [old] });
  for (const u of data) await clerk.users.deleteUser(u.id);
  await User.deleteMany({ email: old });
}
const ids: Record<string, string> = {};
for (const d of DEMO) ids[d.key] = await ensureClerkUser(d);

for (const d of DEMO_LOGINS) await User.updateOne({ clerkId: ids[d.key] }, { $set: demoProfile(d, ids) }, { upsert: true });
await mongoose.disconnect();

console.log('\n✓ Demo accounts ready (password for all four: ' + DEMO_PASSWORD + ')');
for (const d of DEMO) console.log(`  ${d.role.padEnd(8)} ${d.email}`);
