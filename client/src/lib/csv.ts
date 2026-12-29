/** Reads a CSV file as spreadsheets write it: quotes, commas inside quotes, "" for a quote, ; as separator. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0];
  const sep = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}

const COLUMNS: Record<string, string[]> = {
  name: ['name', 'full name', 'employee name'], email: ['email', 'work email', 'email address'], role: ['role'],
  managerEmail: ['manager email', 'manager', 'reports to'], department: ['department', 'team'], jobTitle: ['job title', 'title', 'designation'],
};
export interface ImportRow { name: string; email: string; role?: string; managerEmail?: string; department?: string; jobTitle?: string }

/** Matches columns by their heading, in any order. */
export function peopleFromCsv(text: string): ImportRow[] {
  const [head = [], ...rows] = parseCsv(text);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h.toLowerCase()))]));
  if (at.name < 0 || at.email < 0) throw new Error('The first row needs the headings Name and Email.');
  return rows.map((r) => Object.fromEntries(Object.entries(at).map(([k, i]) => [k, i < 0 ? '' : r[i] ?? ''])) as unknown as ImportRow);
}
