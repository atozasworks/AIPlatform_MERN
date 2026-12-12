import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Markdown from './Markdown.jsx';
import {
  APP_NAME,
  ASSISTANT_LABEL,
  USER_LABEL,
  describeCitation,
  exportSummary,
  formatExportDateTime,
} from '../../lib/exportChat.js';

/**
 * A paper-friendly copy of one chat, handed to the browser's print window
 * (which is also where "Save as PDF" lives).
 *
 * It is attached straight to <body> and hidden on screen. While it is mounted
 * the page is marked `printing-chat`, which makes this copy the only thing that
 * prints (see index.css). Printing any other page is unaffected.
 *
 * `onDone` is called when the browser reports that the print window closed.
 * Some mobile browsers never report it, so the caller must also offer its own
 * way to finish.
 */
export default function PrintableChat({ title, messages, privateCount, onDone }) {
  useEffect(() => {
    const root = document.documentElement;
    const previousTitle = document.title;
    root.classList.add('printing-chat');
    // Browsers suggest the page title as the name of a saved PDF.
    document.title = `${title} - ${APP_NAME}`;

    const finish = () => onDone?.();
    window.addEventListener('afterprint', finish);
    // Wait for the copy to be laid out before the print window opens.
    const timer = window.setTimeout(() => window.print(), 200);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', finish);
      root.classList.remove('printing-chat');
      document.title = previousTitle;
    };
    // Mounted once per print; the chat does not change underneath it.
  }, []);

  const { count, note } = exportSummary(messages, privateCount);

  return createPortal(
    <div className="print-chat" aria-hidden="true">
      <h1>{title}</h1>
      <p className="print-chat-meta">
        Exported from {APP_NAME} on {formatExportDateTime(new Date())} · {count}
      </p>
      {note && <p className="print-chat-meta">{note}</p>}

      {messages.map((message, index) => (
        // The list is fixed for the life of this copy, so the position is a stable key.
        <section key={index} className="print-chat-message">
          <p className="print-chat-speaker">
            {message.role === 'user' ? USER_LABEL : ASSISTANT_LABEL}
          </p>

          {message.role === 'user' ? (
            <>
              {message.text && <div className="print-chat-user">{message.text}</div>}
              {message.attachments?.length > 0 && (
                <p className="print-chat-note">Attached: {message.attachments.join(', ')}</p>
              )}
            </>
          ) : (
            <>
              <Markdown>{message.text}</Markdown>
              {message.stopped && (
                <p className="print-chat-note">(This answer was stopped before it finished.)</p>
              )}
              <PrintedSources citations={message.citations} />
            </>
          )}
        </section>
      ))}
    </div>,
    document.body,
  );
}

/** Sources with their addresses written out: a link cannot be clicked on paper. */
function PrintedSources({ citations }) {
  if (!citations?.length) return null;
  return (
    <div className="print-chat-sources">
      <p>Sources</p>
      <ul>
        {citations.map((raw, index) => {
          const c = describeCitation(raw);
          return (
            <li key={index}>
              {c.label && <span>[{c.label}] </span>}
              <span>{c.title}</span>
              {c.heading && <span> — {c.heading}</span>}
              {c.details.length > 0 && <span> ({c.details.join(' · ')})</span>}
              {c.url && <span className="print-chat-url">{c.url}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
