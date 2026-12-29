/** Rebuilds the demo company now instead of waiting for the nightly reset: npm run seed:org */
import mongoose from 'mongoose';
import { resetDemo } from '../services/demoService.js';

await mongoose.connect(process.env.MONGODB_URI!, { dbName: 'vista' });
const result = await resetDemo();
await mongoose.disconnect();
if (!result) throw new Error('Run `npm run seed` first to create the demo logins.');
console.log(`✓ Demo company ready: ${result.people} people, ${result.requests} leave requests, ${result.audit} audit entries`);
