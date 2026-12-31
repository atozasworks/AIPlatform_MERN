import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useChat } from '../../store/chat.js';
import Spinner from '../ui/Spinner.jsx';
import PrintableChat from './PrintableChat.jsx';
import {
  buildExportFile,
  downloadTextFile,
  exportSummary,
  selectExportMessages,
} from '../../lib/exportChat.js';

/**
 * "Export chat" dialog: download one chat as Markdown or plain text, or send it
 * to the browser's print window (where it can be saved as a PDF).
 *
 * The file is built in the browser from the chat's own messages. `conversation`
 * is `{ id, title }`, or null when the dialog is closed.
 */
export default function ExportChatModal({ conversation, onClose }) {
  const conversationId = conversation?.id || null;
  const title = (conversation?.title || '').trim() || 'Untitled chat';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    setData(null);
    setError(null);
    setPrinting(false);
    if (!conversationId) return undefined;

    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const { messages } = await api.get(`/conversations/${conversationId}/messages`);
        if (cancelled) return;
        // For the chat that is open, export the versions shown on screen.
        const chat = useChat.getState();
        const choices = chat.activeId === conversationId ? chat.branchChoices : {};
        setData(selectExportMessages(messages, choices));
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load this chat.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conversationId, onClose]);

  if (!conversationId) return null;

  const ready = Boolean(data) && data.messages.length > 0;
  const summary = data ? exportSummary(data.messages, data.privateCount) : null;

  const download = (format) => {
    try {
      downloadTextFile(
        buildExportFile(format, {
          title,
          messages: data.messages,
          privateCount: data.privateCount,
        }),
      );
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not create the file.');
    }
  };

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
        aria-labelledby="export-title"
        className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 id="export-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Export chat
        </h2>
        <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400" title={title}>
          {title}
        </p>

        {loading && (
          <div className="flex justify-center py-8">
            <Spinner size={22} />
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        {data && !ready && (
          <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
            {data.privateCount > 0
              ? 'Every message in this chat is private, so there is nothing to export.'
              : 'This chat has no messages to export yet.'}
          </p>
        )}

        {ready && !printing && (
          <>
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              {summary.count}
              {summary.note ? ` · ${summary.note}` : ''}
            </p>
            <div className="mt-3 space-y-2">
              <ExportOption
                label="Markdown (.md)"
                hint="Keeps headings, tables and code blocks."
                onClick={() => download('markdown')}
              />
              <ExportOption
                label="Plain text (.txt)"
                hint="Opens in any program."
                onClick={() => download('text')}
              />
              <ExportOption
                label="Print or save as PDF"
                hint="Opens your browser's print window."
                onClick={() => setPrinting(true)}
              />
            </div>
          </>
        )}

        {ready && printing && (
          <>
            <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">
              Your browser&apos;s print window is opening. To make a PDF, choose
              &ldquo;Save as PDF&rdquo; as the printer there.
            </p>
            <PrintableChat
              title={title}
              messages={data.messages}
              privateCount={data.privateCount}
              onDone={onClose}
            />
          </>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {printing ? 'Done' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ExportOption({ label, hint, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full flex-col rounded-xl border border-slate-200 px-3.5 py-2.5 text-left transition hover:border-violet-400 hover:bg-violet-50 dark:border-slate-700 dark:hover:border-violet-500 dark:hover:bg-violet-950/30"
    >
      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</span>
      <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>
    </button>
  );
}
