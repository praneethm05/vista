import { useState } from 'react';
import { useAction, useApi, send } from '../lib/api';
import type { DocMeta } from '../lib/types';
import { Alert, Icon, toast } from './ui';

const TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const MAX_MB = 4;
const MAX_FILES = 5;

/** Lists attached documents; opens them with the auth token (they are not public URLs). */
export function DocumentList({ docs, canVerify = false }: { docs: DocMeta[]; canVerify?: boolean }) {
  const api = useApi();
  const { busy, error, run } = useAction();
  if (docs.length === 0) return <p className="text-small text-muted">No documents attached.</p>;
  const open = (doc: DocMeta) => {
    // Opened right away, because browsers block windows that appear after a wait.
    const tab = window.open('', '_blank');
    run(doc._id, async () => {
      try {
        const url = URL.createObjectURL(await api<Blob>(`/documents/${doc._id}`));
        if (tab) tab.location.href = url; else window.location.href = url;
      } catch (e) { tab?.close(); throw e; }
    });
  };
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {docs.map((d) => (
          <li key={d._id} className="flex flex-wrap items-center gap-2 rounded-control border border-line p-2">
            <button type="button" onClick={() => open(d)} className="flex min-w-0 flex-1 items-center gap-3 rounded-control px-1 py-1 text-left hover:bg-brand-tint">
              <span className="grid size-8 place-items-center rounded-md bg-accent-tint text-tiny font-bold text-accent">{d.mimeType.includes('pdf') ? 'PDF' : 'IMG'}</span>
              <span className="min-w-0 flex-1 truncate text-small font-medium">{d.filename}</span>
              <span className="text-tiny text-muted">{busy === d._id ? 'Opening…' : `${Math.max(1, Math.round(d.size / 1024))} KB`}</span>
            </button>
            {d.verifiedBy ? <span className="chip bg-success-tint text-success"><Icon name="check" size={13} />Checked by {d.verifiedBy}</span>
              : canVerify && <button type="button" className="btn-ghost px-3 py-1.5" disabled={!!busy} onClick={() => run('verify', async () => { await api(`/documents/${d._id}/verify`, send('POST')); toast('Marked as checked.'); })}>Mark as checked</button>}
          </li>
        ))}
      </ul>
      {error && <Alert>{error.message}</Alert>}
    </div>
  );
}

/** File picker that uploads immediately and reports the new documents. */
export function DocumentUpload({ value, onChange }: { value: DocMeta[]; onChange: (docs: DocMeta[]) => void }) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  async function upload(files: File[]) {
    setBusy(true);
    const problems: string[] = [];
    const added: DocMeta[] = [];
    for (const file of files) {
      if (value.length + added.length >= MAX_FILES) { problems.push(`You can attach up to ${MAX_FILES} files.`); break; }
      if (!TYPES.includes(file.type)) { problems.push(`${file.name} is not a PDF, PNG or JPG.`); continue; }
      if (file.size > MAX_MB * 1024 * 1024) { problems.push(`${file.name} is larger than ${MAX_MB} MB.`); continue; }
      const form = new FormData();
      form.append('file', file);
      try {
        const doc = await api<{ id: string; filename: string; mimeType: string; size: number }>('/documents', { method: 'POST', body: form });
        added.push({ _id: doc.id, filename: doc.filename, mimeType: doc.mimeType, size: doc.size });
      } catch (e) { problems.push(`${file.name}: ${(e as Error).message}`); }
    }
    if (added.length) onChange([...value, ...added]); // files that worked stay, even if another one failed
    setErrors(problems);
    setBusy(false);
  }
  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer flex-col items-center gap-1 rounded-control border-2 border-dashed border-brand/30 bg-surface px-4 py-5 text-center focus-within:ring-2 focus-within:ring-brand hover:bg-brand-tint">
        <span className="text-small font-semibold text-brand">{busy ? 'Uploading…' : 'Choose files'}</span>
        <span className="text-tiny text-muted">PDF, PNG or JPG · up to {MAX_MB} MB each · {MAX_FILES} files at most</span>
        <input type="file" aria-label="Attach documents" accept=".pdf,.png,.jpg,.jpeg" multiple className="sr-only" disabled={busy} onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) upload(files); }} />
      </label>
      {errors.map((e) => <Alert key={e}>{e}</Alert>)}
      {value.map((d) => (
        <div key={d._id} className="flex items-center gap-2 rounded-control border border-line bg-surface px-3 py-2 text-small">
          <Icon name="clip" size={15} /><span className="flex-1 truncate">{d.filename}</span>
          <button type="button" className="text-tiny font-semibold text-danger" aria-label={`Remove ${d.filename}`} onClick={() => onChange(value.filter((x) => x._id !== d._id))}>Remove</button>
        </div>
      ))}
    </div>
  );
}
