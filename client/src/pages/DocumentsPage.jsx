import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import ThemeToggle from '../components/ui/ThemeToggle.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import Spinner from '../components/ui/Spinner.jsx';
import {
  ACCEPTED_UPLOAD_TYPES,
  MAX_UPLOAD_BYTES,
  describeUsage,
  documentKind,
  documentStatus,
  filterDocuments,
  formatBytes,
  formatDocumentDate,
  uploadProblem,
} from '../lib/documents.js';

/** The list shows a filter box once it is long enough to need one. */
const FILTER_FROM = 6;

/**
 * "My documents": the signed-in user's private library.
 *
 * Every file attached in a chat is already stored and searched by the answer
 * modes that use sources; this page is where the user can see those files, add
 * more, rename them and delete them. It only calls the existing documents API
 * and does not touch the chat state.
 */
export default function DocumentsPage() {
  const [documents, setDocuments] = useState([]);
  const [usage, setUsage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState('');
  const [uploads, setUploads] = useState([]);
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [actionError, setActionError] = useState(null);
  const fileInputRef = useRef(null);
  const mounted = useRef(true);
  // Enter both commits and blurs the box; this makes the second call a no-op.
  const renamingRef = useRef(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const data = await api.get('/rag/documents?mine=true&limit=200');
      if (!mounted.current) return;
      setDocuments(Array.isArray(data?.documents) ? data.documents : []);
      setUsage(data?.usage || null);
      setLoadError(null);
    } catch (err) {
      if (!mounted.current) return;
      setLoadError(err.message || 'Could not load your documents.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const usageInfo = useMemo(() => describeUsage(usage), [usage]);
  const visible = useMemo(() => filterDocuments(documents, query), [documents, query]);
  const uploading = uploads.some((u) => u.status === 'uploading' || u.status === 'waiting');

  const patchUpload = (id, patch) =>
    setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  const onFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    setActionError(null);
    const batch = files.map((file) => ({
      id: `up-${crypto.randomUUID()}`,
      name: file.name,
      status: 'waiting',
      message: '',
      file,
    }));
    setUploads(batch.map(({ file: _file, ...row }) => row));

    // One at a time: the server reads each file (OCR for images) as it arrives.
    for (const item of batch) {
      const problem = uploadProblem(item.file);
      if (problem) {
        patchUpload(item.id, { status: 'error', message: problem });
        continue;
      }
      patchUpload(item.id, { status: 'uploading' });
      try {
        const form = new FormData();
        form.append('file', item.file, item.file.name);
        form.append('title', item.file.name);
        const { reused } = await api.upload('/rag/documents/upload', form);
        if (!mounted.current) return;
        patchUpload(item.id, {
          status: 'done',
          message: reused ? 'Already in your library.' : 'Added.',
        });
      } catch (err) {
        if (!mounted.current) return;
        patchUpload(item.id, {
          status: 'error',
          message: err.message || 'Could not add this file.',
        });
      }
    }
    await load({ quiet: true });
  };

  const startRename = (doc) => {
    setActionError(null);
    renamingRef.current = doc.id;
    setRenamingId(doc.id);
    setRenameValue(doc.title || '');
  };

  const cancelRename = () => {
    renamingRef.current = null;
    setRenamingId(null);
  };

  const commitRename = async (doc) => {
    if (renamingRef.current !== doc.id) return;
    renamingRef.current = null;
    const title = renameValue.trim();
    setRenamingId(null);
    if (!title || title === doc.title) return;
    setBusyId(doc.id);
    try {
      const { document } = await api.patch(`/rag/documents/${doc.id}`, { title });
      if (!mounted.current) return;
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? { ...d, ...document } : d)));
    } catch (err) {
      if (mounted.current) setActionError(err.message || 'Could not rename this document.');
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    const doc = deleteTarget;
    setDeleteTarget(null);
    if (!doc) return;
    setActionError(null);
    setBusyId(doc.id);
    try {
      await api.delete(`/rag/documents/${doc.id}`);
      if (!mounted.current) return;
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      await load({ quiet: true });
    } catch (err) {
      if (mounted.current) setActionError(err.message || 'Could not delete this document.');
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
            Back to chat
          </Link>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        <h1 className="text-2xl font-bold tracking-tight">My documents</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Files you add here, and files you attach in a chat, are kept in your private library.
          Only you can see them. Answer modes that use sources, such as Balanced and Detailed,
          search them automatically and cite what they use. To answer from your files only, choose
          the &ldquo;My documents&rdquo; answer mode. Only the text read from a file is stored, not
          the file itself.
        </p>

        <section
          aria-label="Library usage"
          className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {usage
                  ? `${usageInfo.used} of ${usageInfo.limit} documents used`
                  : 'Document allowance'}
              </p>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={usageInfo.limit || 100}
                aria-valuenow={usageInfo.used}
                aria-label="Documents used"
              >
                <div
                  className={`h-full rounded-full transition-all ${
                    usageInfo.full
                      ? 'bg-red-500'
                      : usageInfo.nearlyFull
                        ? 'bg-amber-500'
                        : 'bg-gradient-to-r from-blue-600 to-violet-600'
                  }`}
                  style={{ width: `${usageInfo.percent}%` }}
                />
              </div>
              {usageInfo.full && (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                  Your library is full. Delete a document to add or attach another file.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || usageInfo.full}
              className="inline-flex flex-none items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/20 transition hover:from-blue-700 hover:to-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? <Spinner size={16} /> : <span className="text-lg leading-none">+</span>}
              {uploading ? 'Adding…' : 'Add files'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_UPLOAD_TYPES}
              onChange={onFilesSelected}
              className="hidden"
              aria-label="Add files to your library"
            />
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            PDF, Word, Excel, text and image files, up to {formatBytes(MAX_UPLOAD_BYTES)} each. Text in
            images is read automatically.
          </p>

          {uploads.length > 0 && (
            <ul className="mt-3 space-y-1.5" aria-live="polite">
              {uploads.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60"
                >
                  <span className="min-w-0 flex-1 truncate font-medium" title={u.name}>
                    {u.name}
                  </span>
                  <span
                    className={`flex-none ${
                      u.status === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : u.status === 'done'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {u.status === 'waiting' && 'Waiting…'}
                    {u.status === 'uploading' && 'Reading file…'}
                    {(u.status === 'done' || u.status === 'error') && u.message}
                  </span>
                </li>
              ))}
              {!uploading && (
                <li className="text-right">
                  <button
                    type="button"
                    onClick={() => setUploads([])}
                    className="text-xs font-medium text-slate-500 hover:text-violet-600 dark:hover:text-violet-400"
                  >
                    Clear
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>

        {actionError && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
          >
            {actionError}
          </p>
        )}

        <section aria-label="Your documents" className="mt-6">
          {documents.length >= FILTER_FROM && (
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by name…"
              aria-label="Filter documents by name"
              className="mb-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-500 dark:border-slate-700 dark:bg-slate-900"
            />
          )}

          {loading ? (
            <div className="flex justify-center py-12">
              <Spinner size={24} />
            </div>
          ) : loadError ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <p>{loadError}</p>
              <button
                type="button"
                onClick={() => load()}
                className="mt-2 font-medium underline underline-offset-2"
              >
                Try again
              </button>
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-12 text-center dark:border-slate-700">
              <p className="text-sm font-medium">No documents yet</p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Add a file here, or attach one in a chat, and it will appear in this list.
              </p>
            </div>
          ) : visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No document name matches &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="space-y-2">
              {visible.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  busy={busyId === doc.id}
                  renaming={renamingId === doc.id}
                  renameValue={renameValue}
                  onRenameChange={setRenameValue}
                  onStartRename={() => startRename(doc)}
                  onCommitRename={() => commitRename(doc)}
                  onCancelRename={cancelRename}
                  onDelete={() => setDeleteTarget(doc)}
                />
              ))}
            </ul>
          )}
        </section>
      </main>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete this document?"
        message={
          deleteTarget
            ? `"${deleteTarget.title}" will be removed from your library and answers will stop using it. Chats where you attached it keep what was already sent.`
            : ''
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

const STATUS_TONE = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-900',
  busy: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:ring-amber-900',
  failed: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/50 dark:text-red-400 dark:ring-red-900',
};

function DocumentRow({
  doc,
  busy,
  renaming,
  renameValue,
  onRenameChange,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onDelete,
}) {
  const status = documentStatus(doc);
  const details = [
    documentKind(doc.title),
    // A document that failed has no stored text to measure.
    doc.byteSize > 0 ? `${formatBytes(doc.byteSize)} of text` : '',
    formatDocumentDate(doc.createdAt),
  ].filter(Boolean);

  return (
    <li
      className={`rounded-2xl border border-slate-200 bg-white p-3 transition dark:border-slate-800 dark:bg-slate-900 ${
        busy ? 'opacity-60' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
          aria-hidden
        >
          <svg
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5" />
          </svg>
        </span>

        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              value={renameValue}
              maxLength={300}
              onChange={(e) => onRenameChange(e.target.value)}
              onBlur={onCommitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onCommitRename();
                if (e.key === 'Escape') onCancelRename();
              }}
              aria-label="Document name"
              className="w-full rounded-md border border-violet-300 bg-white px-2 py-1 text-sm outline-none dark:border-violet-700 dark:bg-slate-900"
            />
          ) : (
            <p className="break-words text-sm font-medium" title={doc.title}>
              {doc.title}
            </p>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${STATUS_TONE[status.tone]}`}
              title={status.hint}
            >
              {status.label}
            </span>
            <span>{details.join(' · ')}</span>
          </p>
          {status.tone === 'failed' && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">{status.hint}</p>
          )}
        </div>

        <div className="flex flex-none items-center gap-1">
          {status.tone !== 'failed' && (
            <button
              type="button"
              onClick={onStartRename}
              disabled={busy || renaming}
              className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label={`Rename ${doc.title}`}
            >
              Rename
            </button>
          )}
          <button
            type="button"
            onClick={onDelete}
            disabled={busy}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
            aria-label={`Delete ${doc.title}`}
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}
