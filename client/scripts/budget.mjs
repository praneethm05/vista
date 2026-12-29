/**
 * Fails when the app gets too heavy. Run after `npm run build`: npm run budget
 * Sizes are gzipped, which is what people download.
 */
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const LIMITS = { first: 150, page: 10, css: 12 }; // kB
const dist = [process.argv[2], 'dist', '../server/public'].find((d) => d && existsSync(join(d, 'index.html')));
if (!dist) { console.error('No build found. Run: npm run build'); process.exit(1); }
const kb = (f) => gzipSync(readFileSync(f)).length / 1024;
const assets = join(dist, 'assets');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const files = readdirSync(assets);
const isFirst = (f) => html.includes(f);
const js = files.filter((f) => f.endsWith('.js'));
const shared = js.filter((f) => !/^[A-Z]/.test(f)); // pages are named after their component
const rows = [
  ['Needed on every page (JS)', shared.reduce((n, f) => n + kb(join(assets, f)), 0), LIMITS.first],
  ['Styles', files.filter((f) => f.endsWith('.css') && isFirst(f)).reduce((n, f) => n + kb(join(assets, f)), 0), LIMITS.css],
  ...js.filter((f) => !shared.includes(f)).map((f) => [f.replace(/-[\w-]{8}\.js$/, ''), kb(join(assets, f)), LIMITS.page]),
];
let failed = false;
for (const [name, size, limit] of rows) {
  const over = size > limit;
  failed ||= over;
  console.log(`${over ? 'TOO BIG' : 'ok     '} ${size.toFixed(1).padStart(6)} kB of ${limit} kB  ${name}`);
}
process.exit(failed ? 1 : 0);
