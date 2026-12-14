import { useEffect, useRef, useState } from 'react';
import { MAX_FOLDER_NAME_LENGTH, folderNameProblem } from '../../lib/chatFolders.js';

/** Shared dialog frame: dimmed backdrop, Escape and backdrop click close it. */
function Dialog({ titleId, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <button
        type="button"
        className="absolute inset-0 bg-black/40"
        aria-label="Close dialog"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex max-h-[85vh] w-full max-w-sm flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        {children}
      </div>
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-500 dark:border-slate-700 dark:bg-slate-800';
const quietButton =
  'rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800';
const mainButton =
  'rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50';

/**
 * Asks for a folder name: used both to create a folder and to rename one.
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {string} props.title
 * @param {string} [props.initialName]
 * @param {Array<{ id: string, name: string }>} props.folders  To refuse a name already in use.
 * @param {string|null} [props.exceptId]  The folder being renamed.
 * @param {string} props.confirmLabel
 * @param {(name: string) => Promise<void>} props.onSubmit
 * @param {() => void} props.onClose
 */
export function FolderNameModal({ open, ...rest }) {
  // Mounted only while open: every opening starts from a clean form.
  return open ? <FolderNameForm {...rest} /> : null;
}

function FolderNameForm({
  title,
  initialName = '',
  folders,
  exceptId = null,
  confirmLabel,
  onSubmit,
  onClose,
}) {
  const [name, setName] = useState(initialName);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    // Typing can start at once, and replaces the name being renamed.
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const problem = folderNameProblem(name, folders, exceptId);
  const unchanged = name.trim() === initialName.trim() && Boolean(initialName);

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (problem || saving) return;
    if (unchanged) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save the folder.');
      setSaving(false);
    }
  };

  const shown = error || (touched && problem) || '';

  return (
    <Dialog titleId="folder-name-title" onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id="folder-name-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {title}
        </h2>
        <label htmlFor="folder-name-input" className="mt-3 block text-sm text-slate-600 dark:text-slate-300">
          Folder name
        </label>
        <input
          id="folder-name-input"
          ref={inputRef}
          value={name}
          maxLength={MAX_FOLDER_NAME_LENGTH}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={Boolean(shown)}
          aria-describedby={shown ? 'folder-name-error' : undefined}
          autoComplete="off"
          className={`mt-1 ${inputClass}`}
        />
        {shown && (
          <p id="folder-name-error" role="alert" className="mt-1.5 text-xs text-red-600 dark:text-red-400">
            {shown}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={quietButton}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={mainButton}>
            {saving ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Picks the folder a chat belongs in: any existing folder, no folder, or a
 * new folder made on the spot.
 *
 * @param {object} props
 * @param {{ id: string, title: string, folder?: string|null }|null} props.conversation  Null = closed.
 * @param {Array<{ id: string, name: string, count: number }>} props.folders
 * @param {(folderId: string|null) => Promise<void>} props.onMove
 * @param {(name: string) => Promise<{ id: string }>} props.onCreate
 * @param {() => void} props.onClose
 */
export function MoveToFolderModal({ conversation, ...rest }) {
  // Mounted only while open: every opening starts from a clean form.
  return conversation ? <MoveToFolderForm conversation={conversation} {...rest} /> : null;
}

function MoveToFolderForm({ conversation, folders, onMove, onCreate, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [newName, setNewName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const firstRef = useRef(null);

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const current = folders.some((f) => f.id === conversation.folder) ? conversation.folder : null;

  const move = async (folderId) => {
    if (busy) return;
    if (folderId === current) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onMove(folderId);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not move this chat.');
      setBusy(false);
    }
  };

  const nameProblem = folderNameProblem(newName, folders);
  const createAndMove = async (e) => {
    e.preventDefault();
    setNameTouched(true);
    if (nameProblem || busy) return;
    setBusy(true);
    setError(null);
    try {
      const folder = await onCreate(newName.trim());
      await onMove(folder.id);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not create the folder.');
      setBusy(false);
    }
  };

  const option = (selected) =>
    `flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition disabled:opacity-60 ${
      selected
        ? 'bg-violet-50 font-medium text-violet-800 dark:bg-violet-950/40 dark:text-violet-200'
        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
    }`;

  return (
    <Dialog titleId="move-folder-title" onClose={onClose}>
      <h2 id="move-folder-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
        Move to folder
      </h2>
      <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400" title={conversation.title}>
        {conversation.title || 'This chat'}
      </p>

      <ul className="mt-3 min-h-0 flex-1 space-y-0.5 overflow-y-auto" aria-label="Folders">
        <li>
          <button
            ref={firstRef}
            type="button"
            disabled={busy}
            aria-pressed={current === null}
            onClick={() => move(null)}
            className={option(current === null)}
          >
            <span className="min-w-0 flex-1 truncate">No folder</span>
            {current === null && <CheckIcon />}
          </button>
        </li>
        {folders.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              disabled={busy}
              aria-pressed={current === f.id}
              onClick={() => move(f.id)}
              className={option(current === f.id)}
            >
              <FolderIcon />
              <span className="min-w-0 flex-1 truncate" title={f.name}>
                {f.name}
              </span>
              {current === f.id && <CheckIcon />}
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={createAndMove} className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
        <label htmlFor="move-new-folder" className="block text-xs font-medium text-slate-500 dark:text-slate-400">
          Or put it in a new folder
        </label>
        <div className="mt-1 flex gap-2">
          <input
            id="move-new-folder"
            value={newName}
            maxLength={MAX_FOLDER_NAME_LENGTH}
            onChange={(e) => {
              setNewName(e.target.value);
              setError(null);
            }}
            placeholder="New folder name"
            autoComplete="off"
            aria-invalid={Boolean(nameTouched && nameProblem)}
            className={`min-w-0 flex-1 ${inputClass}`}
          />
          <button type="submit" disabled={busy || !newName.trim()} className={mainButton}>
            Create
          </button>
        </div>
        {(error || (nameTouched && newName.trim() && nameProblem)) && (
          <p role="alert" className="mt-1.5 text-xs text-red-600 dark:text-red-400">
            {error || nameProblem}
          </p>
        )}
      </form>

      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onClose} className={quietButton}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}

export function FolderIcon({ className = 'h-4 w-4 flex-none text-slate-400' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="h-4 w-4 flex-none"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}
