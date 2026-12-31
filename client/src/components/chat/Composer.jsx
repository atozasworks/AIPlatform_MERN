import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useChat } from '../../store/chat.js';
import { api } from '../../lib/api.js';
import { PLANS_URL } from '../../lib/plan.js';
import QueueStatus from './QueueStatus.jsx';
import ModePicker from './ModePicker.jsx';
import VoiceInputButton from './VoiceInputButton.jsx';
import TemplatesModal from './TemplatesModal.jsx';
import { useVoiceInput } from '../../hooks/useVoiceInput.js';
import {
  DEFAULT_ATTACHMENT_PROMPT,
  attachmentBlock,
  createImageThumbnail,
} from '../../lib/attachments.js';
import { firstBlankRange, insertIntoDraft } from '../../lib/promptTemplates.js';

/**
 * Broad picker list. Final acceptance is decided server-side after text
 * extraction (PDF / DOCX / Excel / text) or OCR (images). Images are listed so
 * the picker opens freely in the Pictures/Screenshots folders; the API returns
 * a clear error for formats it cannot read.
 */
const ACCEPTED =
  '.pdf,.docx,.doc,.xlsx,.xls,.xlsm,.ods,.txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.log,.xml,.yaml,.yml,.rtf,.js,.ts,.jsx,.tsx,.py,.java,.c,.cpp,.h,.css,.sql,.ini,.conf,.env,.sh,.bat,.ps1,.go,.rs,.php,.rb,.swift,.kt,.tex,.png,.jpg,.jpeg,.webp,.bmp,.svg';
const MAX_BYTES = 2 * 1024 * 1024; // matches RAG_MAX_UPLOAD_BYTES default
/** Combined thumbnail size per message; keeps the request under the 1 MB JSON limit. */
const MAX_THUMBNAILS_CHARS = 720_000;

/**
 * Sticky prompt composer. Enter sends, Shift+Enter adds a newline. While a
 * response is queued or streaming, the send button becomes a Stop button that
 * cancels the job server-side (§5).
 *
 * Attach uploads via POST /rag/documents/upload (multipart). The server
 * extracts text, indexes the private RAG corpus, and returns the text so this
 * turn can ground on the file immediately.
 */
export default function Composer({ plan }) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [attachError, setAttachError] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const isStreaming = useChat((s) => s.isStreaming);
  const sendMessage = useChat((s) => s.sendMessage);
  const stopStreaming = useChat((s) => s.stopStreaming);
  const profiles = useChat((s) => s.profiles);
  const selectedProfile = useChat((s) => s.selectedProfile);
  const defaultProfile = useChat((s) => s.defaultProfile);
  const setProfile = useChat((s) => s.setProfile);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const voice = useVoiceInput({ getText: () => text, setText });

  // Dictated words arrive without a keystroke, so the box is resized here too.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  // Files waiting to be sent do not cross between a saved chat and a
  // temporary one: a file attached for one would otherwise be kept (or not
  // kept) by the rules of the other. Typed text stays.
  const temporary = useChat((s) => s.temporary);
  useEffect(() => {
    setAttachments((prev) => {
      prev.forEach((a) => a.previewUrl && URL.revokeObjectURL(a.previewUrl));
      return prev.length ? [] : prev;
    });
    setAttachError(null);
  }, [temporary]);

  const uploading = attachments.some((a) => a.status === 'uploading');
  const readyAttachments = attachments.filter((a) => a.status === 'ready');

  useEffect(() => {
    if (!imagePreview) return undefined;
    const onKeyDown = (event) => event.key === 'Escape' && setImagePreview(null);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [imagePreview]);

  const submit = async () => {
    const value = text.trim();
    if (isStreaming || uploading) return;
    if (!value && readyAttachments.length === 0) return;

    // The extracted text goes to the model inside `content`; the chat bubble
    // hides it and shows the attachment itself from `sentAttachments`.
    let content = value;
    const sentAttachments = [];
    if (readyAttachments.length) {
      const budget = 80_000;
      let used = 0;
      let thumbnailChars = 0;
      const blocks = [];
      for (const a of readyAttachments) {
        const remaining = budget - used;
        if (remaining < 200) break;
        const body = String(a.content || '').slice(0, remaining);
        blocks.push(attachmentBlock(a.title, body));
        used += body.length;

        const meta = { name: a.title, kind: a.isImage ? 'image' : 'file' };
        if (a.thumbnail && thumbnailChars + a.thumbnail.length <= MAX_THUMBNAILS_CHARS) {
          meta.thumbnail = a.thumbnail;
          thumbnailChars += a.thumbnail.length;
        }
        sentAttachments.push(meta);
      }
      const prompt = value || DEFAULT_ATTACHMENT_PROMPT;
      content = `${prompt}\n\n${blocks.join('\n\n')}`;
    }

    // Words still on their way from the microphone must not refill the box.
    voice.cancel();
    setText('');
    attachments.forEach((a) => a.previewUrl && URL.revokeObjectURL(a.previewUrl));
    setAttachments([]);
    setAttachError(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    await sendMessage(content, { attachments: sentAttachments });
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const onInput = (e) => {
    setText(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };

  const closeTemplates = () => {
    setTemplatesOpen(false);
    textareaRef.current?.focus();
  };

  /** Puts a finished template in the box. The user reads it and sends it. */
  const insertTemplate = (templateText) => {
    // Words still on their way from the microphone must not replace it.
    voice.cancel();
    const next = insertIntoDraft(text, templateText);
    setText(next);
    setTemplatesOpen(false);
    // Once the new text is in the box: select the first blank that was left
    // empty, so typing fills it, or go to the end.
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      const offset = next.length - templateText.length;
      const blank = firstBlankRange(templateText);
      el.focus();
      if (blank) el.setSelectionRange(offset + blank[0], offset + blank[1]);
      else el.setSelectionRange(next.length, next.length);
    });
  };

  const openFilePicker = () => {
    if (isStreaming || uploading) return;
    setAttachError(null);
    fileInputRef.current?.click();
  };

  const onFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    for (const file of files) {
      if (file.size > MAX_BYTES) {
        setAttachError(`"${file.name}" exceeds the 2 MB upload limit.`);
        continue;
      }

      const localId = `up-${crypto.randomUUID()}`;
      const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|svg)$/i.test(file.name);
      const previewUrl = isImage ? URL.createObjectURL(file) : null;
      setAttachments((prev) => [
        ...prev,
        { localId, title: file.name, status: 'uploading', previewUrl, isImage },
      ]);

      try {
        const form = new FormData();
        form.append('file', file, file.name);
        form.append('title', file.name);

        // A small copy of the image is stored with the message so the chat
        // shows the picture (not its OCR text), including after a reload.
        const [{ document, reused, content }, thumbnail] = await Promise.all([
          api.upload('/rag/documents/upload', form),
          isImage ? createImageThumbnail(file) : Promise.resolve(null),
        ]);
        // In a temporary chat the file is not kept in the user's documents
        // either: its text is already here for this message. A file that was
        // in their documents before (`reused`) is left alone.
        if (useChat.getState().temporary && document?.id && !reused) {
          api.delete(`/rag/documents/${document.id}`).catch(() => {});
        }
        if (!String(content || '').trim()) {
          throw new Error('No readable text was found in this file.');
        }

        setAttachments((prev) =>
          prev.map((a) =>
            a.localId === localId
              ? {
                  ...a,
                  localId,
                  title: document?.title || file.name,
                  id: document?.id,
                  status: 'ready',
                  reused: Boolean(reused),
                  content,
                  thumbnail,
                }
              : a,
          ),
        );
      } catch (err) {
        setAttachments((prev) => {
          const failed = prev.find((a) => a.localId === localId);
          if (failed?.previewUrl) URL.revokeObjectURL(failed.previewUrl);
          return prev.filter((a) => a.localId !== localId);
        });
        setAttachError(err.message || `Could not attach "${file.name}".`);
      }
    }
  };

  const removeAttachment = (localId) => {
    setAttachments((prev) => {
      const removed = prev.find((a) => a.localId === localId);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((a) => a.localId !== localId);
    });
  };

  const canSend =
    !isStreaming && !uploading && (Boolean(text.trim()) || readyAttachments.length > 0);

  // ATOZAS plan: messages left today. null while plans are not enforced (nothing is shown then).
  const messagesLeft = plan ? plan.left('ai_messages') : null;
  const messagesLimit = plan ? plan.limit('ai_messages') : null;

  return (
    <div className="px-4 pb-2 pt-2">
      <QueueStatus />
      {(attachments.length > 0 || attachError || voice.error) && (
        <div className="mx-auto mb-2 max-w-3xl space-y-1.5">
          {attachments.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {attachments.map((a) => (
                <li
                  key={a.localId}
                  className={a.previewUrl ? 'relative flex w-32 flex-col gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'}
                >
                  {a.previewUrl && <button type="button" onClick={() => setImagePreview(a.previewUrl)} className="block overflow-hidden rounded-lg" aria-label={`Enlarge ${a.title}`}><img src={a.previewUrl} alt={a.title} className="h-24 w-full object-cover" /></button>}
                  {!a.previewUrl && <PaperclipIcon className="h-3.5 w-3.5 flex-none text-violet-500" />}
                  <span className="truncate">{a.title}</span>
                  {a.status === 'uploading' ? (
                    <span className="flex-none text-slate-400">Uploading…</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => removeAttachment(a.localId)}
                      className={a.previewUrl ? 'absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black' : 'flex-none rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700'}
                      aria-label={`Remove ${a.title}`}
                      title="Remove"
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {attachError && (
            <p className="text-xs text-red-600 dark:text-red-400">{attachError}</p>
          )}
          {voice.error && (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">{voice.error}</p>
          )}
        </div>
      )}
      {/* On a phone the box has no room for another button, so it sits above. */}
      {!text && (
        <div className="mx-auto mb-1.5 flex max-w-3xl sm:hidden">
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <TemplatesIcon className="h-3.5 w-3.5" />
            Templates
          </button>
        </div>
      )}
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-3xl border border-slate-200 bg-white p-2 pl-4 shadow-lg shadow-slate-200/50 transition focus-within:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:shadow-black/20">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED}
          multiple
          className="hidden"
          onChange={onFilesSelected}
        />
        <button
          type="button"
          onClick={openFilePicker}
          disabled={isStreaming || uploading}
          title="Attach file (PDF, Word, Excel, text)"
          aria-label="Attach file"
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 dark:hover:bg-slate-800"
        >
          <svg
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => setTemplatesOpen(true)}
          title="Prompt templates"
          aria-label="Prompt templates"
          className="-ml-1 hidden h-9 w-9 flex-none items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 sm:flex"
        >
          <TemplatesIcon className="h-5 w-5" />
        </button>
        <textarea
          ref={textareaRef}
          value={text}
          onChange={onInput}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={voice.listening ? 'Listening…' : "Ask me anything, I'm here to help you with answers, ideas, and more."}
          className="max-h-52 min-w-0 flex-1 resize-none self-center bg-transparent py-2 outline-none"
        />
        <ModePicker
          profiles={profiles}
          value={selectedProfile}
          defaultId={defaultProfile}
          onChange={setProfile}
        />
        <VoiceInputButton voice={voice} />
        <button
          type="button"
          title="Emoji"
          aria-label="Emoji"
          // Hidden on phones and tablets: there the room is needed to type in.
          className="hidden h-9 w-9 flex-none lg:flex items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
        >
          <svg
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M8 14s1.5 2 4 2 4-2 4-2" />
            <line x1="9" y1="9" x2="9.01" y2="9" />
            <line x1="15" y1="9" x2="15.01" y2="9" />
          </svg>
        </button>
        {isStreaming ? (
          <button
            onClick={stopStreaming}
            className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-slate-800 text-white transition hover:bg-slate-700"
            title="Stop generating"
            aria-label="Stop generating"
          >
            <span className="block h-3 w-3 rounded-sm bg-white" />
          </button>
        ) : (
          <button
            onClick={submit}
            disabled={!canSend}
            className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow-md shadow-violet-500/30 transition hover:from-blue-700 hover:to-violet-700 disabled:opacity-40 disabled:shadow-none"
            title="Send message"
            aria-label="Send message"
          >
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
        )}
      </div>
      {messagesLeft !== null && typeof messagesLimit === 'number' && (
        <p className="mx-auto mt-1.5 max-w-3xl px-2 text-center text-[11px] text-slate-400">
          {messagesLeft} of {messagesLimit} messages left today.{' '}
          <Link to={PLANS_URL} className="font-medium text-violet-600 hover:underline dark:text-violet-400">
            {messagesLeft === 0 ? 'Get more' : 'See plans'}
          </Link>
        </p>
      )}
      {templatesOpen && <TemplatesModal onUse={insertTemplate} onClose={closeTemplates} />}
      {imagePreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Image preview" onMouseDown={(event) => { if (event.target === event.currentTarget) setImagePreview(null); }}>
          <button type="button" onClick={() => setImagePreview(null)} className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white text-2xl text-slate-800 shadow hover:bg-slate-100" aria-label="Close image preview" title="Close">×</button>
          <img src={imagePreview} alt="Selected attachment enlarged" className="max-h-[90vh] max-w-[95vw] rounded-lg object-contain shadow-2xl" />
        </div>
      )}
    </div>
  );
}

function PaperclipIcon({ className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

/** A page with lines and a corner star: text that is ready to use. */
function TemplatesIcon({ className }) {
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
      <path d="M12 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
      <path d="M8 12h5M8 16h8" />
      <path d="m18 2 1.2 2.8L22 6l-2.8 1.2L18 10l-1.2-2.8L14 6l2.8-1.2Z" />
    </svg>
  );
}
