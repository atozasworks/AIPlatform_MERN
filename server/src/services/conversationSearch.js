/**
 * Text helpers for searching a user's chats. Pure functions: the database
 * queries live in `conversation.service.js`.
 */

const ATTACHMENT_MARKER = '--- Attached file: ';

/** Escapes a string so it is matched literally inside a regular expression. */
export function escapeRegExp(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The part of a stored message a person actually sees in the chat.
 *
 * A user message carries the text of its attached files after the typed text
 * (`--- Attached file: <name> ---` blocks). The chat hides those blocks, so
 * search must not match inside them or quote them. Mirrors
 * `splitMessageContent` in the client.
 */
export function visibleMessageText(role, content) {
  const value = String(content || '');
  if (role !== 'user') return value;
  if (value.startsWith(ATTACHMENT_MARKER)) return '';
  const at = value.indexOf(`\n\n${ATTACHMENT_MARKER}`);
  return at >= 0 ? value.slice(0, at).trimEnd() : value;
}

/** Drops the Markdown marks that only make sense when rendered. */
function stripMarkdownMarks(text) {
  return text
    .replace(/```[a-z0-9_+-]*/gi, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|`)/g, '');
}

const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/**
 * A short, single-line excerpt of `text` around the first place `query`
 * occurs (case-insensitive), or null when it does not occur.
 *
 * Markdown marks are removed when the query is still found without them, so
 * an excerpt reads like the rendered answer rather than its source.
 *
 * @returns {string | null}
 */
export function makeSnippet(text, query, { before = 40, after = 100 } = {}) {
  const needle = oneLine(query);
  if (!needle) return null;
  const pattern = new RegExp(escapeRegExp(needle), 'i');

  let source = oneLine(stripMarkdownMarks(String(text || '')));
  let match = pattern.exec(source);
  if (!match) {
    source = oneLine(text);
    match = pattern.exec(source);
  }
  if (!match) return null;

  let start = Math.max(0, match.index - before);
  let end = Math.min(source.length, match.index + match[0].length + after);
  // Do not start or stop in the middle of a word when a space is close by.
  if (start > 0) {
    const space = source.indexOf(' ', start);
    if (space !== -1 && space < match.index) start = space + 1;
  }
  if (end < source.length) {
    const space = source.lastIndexOf(' ', end);
    if (space > match.index + match[0].length) end = space;
  }

  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

export default { escapeRegExp, visibleMessageText, makeSnippet };
