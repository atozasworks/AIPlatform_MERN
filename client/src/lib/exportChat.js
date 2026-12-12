/**
 * Turning one chat into a file the user can keep: Markdown or plain text.
 * (Printing uses the same message selection; see PrintableChat.jsx.)
 *
 * Everything here is built in the browser from the messages the user can
 * already see. Nothing is sent anywhere.
 */

import { buildDisplayPath } from './messageTree.js';
import { getMessageDisplay } from './attachments.js';

export const APP_NAME = 'AtozAS AI';
export const USER_LABEL = 'You';
export const ASSISTANT_LABEL = 'ATOZAS AI';

/** Answers that never finished have nothing worth keeping. */
const UNFINISHED = new Set(['pending', 'streaming', 'error']);

const WEB_TYPE = 'web';

/**
 * The messages an export contains: the conversation as it reads on screen.
 *
 * - One version at each edited prompt or regenerated answer: the one picked in
 *   `branchChoices`, otherwise the newest (the same rule the chat uses).
 * - Private messages are left out, as they are on a shared link, and counted so
 *   the file can say so. A file is easy to pass on; the lock should survive it.
 * - Failed and unfinished answers are left out. A stopped answer is kept and
 *   marked, because the user saw that text.
 * - Attachment text that was added for the model is not included; the
 *   attachment is listed by name instead.
 *
 * @returns {{ messages: Array<object>, privateCount: number }}
 */
export function selectExportMessages(allMessages, branchChoices = {}) {
  const usable = (Array.isArray(allMessages) ? allMessages : []).filter(
    (m) => m && (m.role === 'user' || m.role === 'assistant'),
  );
  const path = buildDisplayPath(usable, branchChoices || {});

  const messages = [];
  let privateCount = 0;

  for (const message of path) {
    if (message.isPrivate) {
      privateCount += 1;
      continue;
    }

    if (message.role === 'user') {
      const display = getMessageDisplay(message);
      const attachments = display.attachments
        .map((a) => String(a?.name || '').trim())
        .filter(Boolean);
      const text = String(display.text || '').trim();
      if (!text && !attachments.length) continue;
      messages.push({ role: 'user', text, attachments, createdAt: message.createdAt || null });
      continue;
    }

    if (UNFINISHED.has(message.status)) continue;
    const text = String(message.content || '').trim();
    if (!text) continue;
    messages.push({
      role: 'assistant',
      text,
      citations: Array.isArray(message.citations) ? message.citations : [],
      stopped: message.status === 'stopped',
      createdAt: message.createdAt || null,
    });
  }

  return { messages, privateCount };
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * Walks the lines of a Markdown text and reports, for each, whether it is
 * inside a fenced code block. Returns the fence still open at the end, if any.
 */
function scanFences(lines) {
  const inside = [];
  let open = null;
  for (const line of lines) {
    const match = FENCE_RE.exec(line);
    if (!open) {
      if (match) {
        open = match[1];
        inside.push(true);
      } else {
        inside.push(false);
      }
      continue;
    }
    inside.push(true);
    if (
      match &&
      match[1][0] === open[0] &&
      match[1].length >= open.length &&
      match[2].trim() === ''
    ) {
      open = null;
    }
  }
  return { inside, open };
}

/**
 * Closes a code block that was left open (a stopped answer often ends in one).
 * Without this, everything after it in the file would be shown as code.
 */
export function closeOpenFence(text) {
  const value = String(text || '');
  const { open } = scanFences(value.split('\n'));
  return open ? `${value}\n${open}` : value;
}

/**
 * Keeps the line breaks of something a person typed. Markdown joins lines that
 * follow each other into one paragraph; two trailing spaces prevent that.
 * Code blocks and blank lines are left exactly as they are.
 */
export function keepLineBreaks(text) {
  const lines = String(text || '').split('\n');
  const { inside } = scanFences(lines);
  return lines
    .map((line, i) => {
      const next = lines[i + 1];
      if (inside[i] || next === undefined || inside[i + 1]) return line;
      if (!line.trim() || !next.trim()) return line;
      return `${line.replace(/\s+$/, '')}  `;
    })
    .join('\n');
}

/**
 * Makes raw HTML in a message stay text.
 *
 * The chat never runs HTML that appears in a message: `<b>` is shown as the
 * characters `<b>`. Many Markdown viewers do interpret it, so in the file each
 * tag opening is escaped. Code blocks and `inline code` are left as they are;
 * nothing is interpreted there.
 */
export function escapeRawHtml(text) {
  const lines = String(text || '').split('\n');
  const { inside } = scanFences(lines);
  return lines
    .map((line, i) => {
      if (inside[i] || !line.includes('<')) return line;
      // Odd pieces are inline code spans (text between matching backtick runs).
      return line
        .split(/(`+[^`]*`+)/)
        .map((piece, n) => (n % 2 ? piece : piece.replace(/<(?=[a-zA-Z/!?])/g, '\\<')))
        .join('');
    })
    .join('\n');
}

function oneLine(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text that is safe inside Markdown link brackets or a heading. */
function escapeInline(value) {
  return oneLine(value).replace(/([\\[\]`*_<>])/g, '\\$1');
}

/** Only http(s) addresses become links, with the characters that end a link encoded. */
function safeUrl(value) {
  const url = String(value || '').trim();
  if (!/^https?:\/\/\S/i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) return null;
  // encodeURIComponent leaves brackets alone, so they are encoded by hand.
  return url.replace(
    /[()<>\s]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
}

function validDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "12 Dec 2026" — written out, so the month and day cannot be mixed up. */
export function formatExportDate(value, { locale = 'en-GB', timeZone } = {}) {
  const date = validDate(value);
  if (!date) return '';
  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

/** "12 Dec 2026, 14:05" */
export function formatExportDateTime(value, { locale = 'en-GB', timeZone } = {}) {
  const date = validDate(value);
  if (!date) return '';
  return date.toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });
}

/** The details shown for one source, in the order the chat shows them. */
export function describeCitation(citation, dateOptions) {
  const isWeb = citation?.sourceType === WEB_TYPE;
  const details = [];
  if (isWeb && citation.siteName) details.push(oneLine(citation.siteName));
  if (isWeb) {
    const published = formatExportDate(citation.publishedAt, dateOptions);
    const retrieved = formatExportDateTime(citation.retrievedAt, dateOptions);
    if (published) details.push(`Published ${published}`);
    if (retrieved) details.push(`Retrieved ${retrieved}`);
  }
  return {
    label: oneLine(citation?.label),
    title: oneLine(citation?.title) || 'Untitled source',
    heading: oneLine(citation?.heading),
    url: safeUrl(citation?.sourceUri),
    details,
  };
}

/** "4 messages" and, when some were left out, a sentence saying so. */
export function exportSummary(messages, privateCount) {
  const count = `${messages.length} ${messages.length === 1 ? 'message' : 'messages'}`;
  if (!privateCount) return { count, note: '' };
  const note =
    privateCount === 1
      ? '1 private message is not included.'
      : `${privateCount} private messages are not included.`;
  return { count, note };
}

function cleanTitle(title) {
  return oneLine(title) || 'Untitled chat';
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

export function chatToMarkdown({ title, messages = [], privateCount = 0, exportedAt, ...dateOptions }) {
  const { count, note } = exportSummary(messages, privateCount);
  const when = formatExportDateTime(exportedAt || new Date(), dateOptions);

  const out = [`# ${escapeInline(cleanTitle(title))}`, ''];
  out.push(`_Exported from ${APP_NAME} on ${when} · ${count}_`);
  if (note) out.push('', `_${note}_`);

  for (const message of messages) {
    out.push('', '---', '');

    if (message.role === 'user') {
      out.push(`### ${USER_LABEL}`, '');
      if (message.text) out.push(closeOpenFence(keepLineBreaks(escapeRawHtml(message.text))));
      if (message.attachments?.length) {
        if (message.text) out.push('');
        out.push(`_Attached: ${message.attachments.map(escapeInline).join(', ')}_`);
      }
      continue;
    }

    out.push(`### ${ASSISTANT_LABEL}`, '', closeOpenFence(escapeRawHtml(message.text)));
    if (message.stopped) out.push('', '_(This answer was stopped before it finished.)_');

    if (message.citations?.length) {
      out.push('', '**Sources**', '');
      for (const raw of message.citations) {
        const c = describeCitation(raw, dateOptions);
        const name = c.url ? `[${escapeInline(c.title)}](${c.url})` : escapeInline(c.title);
        let line = c.label ? `- \\[${escapeInline(c.label)}\\] ${name}` : `- ${name}`;
        if (c.heading) line += ` — ${escapeInline(c.heading)}`;
        if (c.details.length) line += ` (${c.details.map(escapeInline).join(' · ')})`;
        out.push(line);
      }
    }
  }

  return `${out.join('\n')}\n`;
}

/* ------------------------------------------------------------------ */
/* Plain text                                                          */
/* ------------------------------------------------------------------ */

const RULE = '-'.repeat(60);

export function chatToText({ title, messages = [], privateCount = 0, exportedAt, ...dateOptions }) {
  const { count, note } = exportSummary(messages, privateCount);
  const when = formatExportDateTime(exportedAt || new Date(), dateOptions);
  const heading = cleanTitle(title);

  const out = [heading, '='.repeat(Math.min(60, Math.max(3, [...heading].length))), ''];
  out.push(`Exported from ${APP_NAME} on ${when} · ${count}`);
  if (note) out.push(note);

  for (const message of messages) {
    out.push('', RULE, '');

    if (message.role === 'user') {
      out.push(`${USER_LABEL}:`);
      if (message.text) out.push(message.text);
      if (message.attachments?.length) {
        out.push(`[Attached: ${message.attachments.map(oneLine).join(', ')}]`);
      }
      continue;
    }

    out.push(`${ASSISTANT_LABEL}:`, message.text);
    if (message.stopped) out.push('', '(This answer was stopped before it finished.)');

    if (message.citations?.length) {
      out.push('', 'Sources:');
      for (const raw of message.citations) {
        const c = describeCitation(raw, dateOptions);
        let line = c.label ? `  [${c.label}] ${c.title}` : `  ${c.title}`;
        if (c.heading) line += ` — ${c.heading}`;
        if (c.details.length) line += ` (${c.details.join(' · ')})`;
        out.push(line);
        if (c.url) out.push(`       ${c.url}`);
      }
    }
  }

  return `${out.join('\n')}\n`;
}

/* ------------------------------------------------------------------ */
/* File name and download                                              */
/* ------------------------------------------------------------------ */

const MAX_NAME_CHARS = 80;
const RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * A file name every operating system accepts, built from the chat title.
 * Letters of any script are kept; only characters that file systems refuse are
 * removed.
 */
export function exportFileName(title, extension, date = new Date()) {
  let base = String(title ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  base = [...base].slice(0, MAX_NAME_CHARS).join('').replace(/[. ]+$/, '').replace(/^[. ]+/, '');
  if (!base || RESERVED_NAME_RE.test(base)) base = `${APP_NAME} chat`;

  const day = validDate(date) || new Date();
  const stamp = [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, '0'),
    String(day.getDate()).padStart(2, '0'),
  ].join('-');

  const ext = String(extension || 'txt').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'txt';
  return `${base} - ${stamp}.${ext}`;
}

export const EXPORT_FORMATS = {
  markdown: { extension: 'md', mime: 'text/markdown;charset=utf-8', build: chatToMarkdown },
  text: { extension: 'txt', mime: 'text/plain;charset=utf-8', build: chatToText },
};

/** Builds the file for one format: `{ name, content, mime }`. */
export function buildExportFile(format, { title, messages, privateCount, exportedAt = new Date() }) {
  const spec = EXPORT_FORMATS[format];
  if (!spec) throw new Error(`Unknown export format: ${format}`);
  const body = spec.build({ title, messages, privateCount, exportedAt });
  // A byte-order mark makes older Windows programs read a .txt file as UTF-8,
  // which matters for text that is not in English.
  const content = format === 'text' ? `﻿${body.replace(/\n/g, '\r\n')}` : body;
  return { name: exportFileName(title, spec.extension, exportedAt), content, mime: spec.mime };
}

/** Hands a text file to the browser's download bar. Browser only. */
export function downloadTextFile({ name, content, mime }) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked a little later: some browsers start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
