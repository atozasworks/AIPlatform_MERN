/**
 * Helpers for the sidebar's chat folders and chat search. Pure functions, so
 * the grouping rules can be tested without rendering anything.
 */

export const MAX_FOLDER_NAME_LENGTH = 60;
/** Search starts once this many characters are typed. */
export const MIN_SEARCH_LENGTH = 2;

const when = (c) => new Date(c?.lastMessageAt || c?.updatedAt || c?.createdAt || 0).getTime();

/** Pinned chats first, then newest first: the order the server lists chats in. */
export function byPinnedThenRecent(a, b) {
  if (Boolean(a?.pinned) !== Boolean(b?.pinned)) return a?.pinned ? -1 : 1;
  return when(b) - when(a);
}

/**
 * Adds chats to a list, replacing any that are already in it, and keeps the
 * list in its usual order.
 */
export function mergeConversations(existing, incoming) {
  const byId = new Map();
  for (const c of Array.isArray(existing) ? existing : []) if (c?.id) byId.set(c.id, c);
  for (const c of Array.isArray(incoming) ? incoming : []) {
    if (c?.id) byId.set(c.id, { ...byId.get(c.id), ...c });
  }
  return [...byId.values()].sort(byPinnedThenRecent);
}

/**
 * Splits the loaded chats into what the sidebar shows.
 *
 * - An empty "New chat" shell is hidden unless it is the open chat.
 * - Only chats of the current view are shown (active or archived).
 * - The archived view is one flat list: folders are not shown there.
 * - A chat in a folder appears in that folder only, pinned ones first, then
 *   newest first. A chat whose
 *   folder is not known (it was deleted, or folders are still loading) is
 *   treated as not being in a folder, so it is never lost from view.
 * - `query` narrows every list to titles containing it.
 *
 * @returns {{ pinned: object[], recent: object[], byFolder: Record<string, object[]>, total: number }}
 */
export function groupConversations(
  conversations,
  { activeId = null, showArchived = false, folders = [], query = '' } = {},
) {
  const q = String(query || '').trim().toLowerCase();
  const visible = (Array.isArray(conversations) ? conversations : []).filter((c) => {
    if (!c) return false;
    if (Boolean(c.archived) !== Boolean(showArchived)) return false;
    // A temporary chat is never listed, whatever else is true of it.
    if (c.temporary) return false;
    if (c.id !== activeId && String(c.title || '').trim() === 'New chat') return false;
    return !q || String(c.title || '').toLowerCase().includes(q);
  });

  if (showArchived) return { pinned: [], recent: visible, byFolder: {}, total: visible.length };

  const known = new Set((Array.isArray(folders) ? folders : []).map((f) => f.id));
  const byFolder = {};
  const pinned = [];
  const recent = [];
  for (const c of visible) {
    if (c.folder && known.has(c.folder)) (byFolder[c.folder] ||= []).push(c);
    else if (c.pinned) pinned.push(c);
    else recent.push(c);
  }
  for (const list of Object.values(byFolder)) list.sort(byPinnedThenRecent);
  return { pinned, recent, byFolder, total: visible.length };
}

/**
 * Why a folder name cannot be used, or '' when it can. Mirrors the server's
 * rules so the message appears before anything is sent.
 */
export function folderNameProblem(name, folders = [], exceptId = null) {
  const value = String(name ?? '').trim();
  if (!value) return 'Enter a name for the folder.';
  if (value.length > MAX_FOLDER_NAME_LENGTH) {
    return `Use ${MAX_FOLDER_NAME_LENGTH} characters or fewer.`;
  }
  if (/[\u0000-\u001f\u007f<>]/.test(value)) return 'That name has characters that are not allowed.';
  const taken = (Array.isArray(folders) ? folders : []).some(
    (f) => f.id !== exceptId && String(f.name || '').trim().toLowerCase() === value.toLowerCase(),
  );
  return taken ? 'You already have a folder with this name.' : '';
}

/**
 * Splits text into pieces, marking the ones that match `query`
 * (case-insensitive, plain text), so a match can be shown highlighted without
 * ever building HTML from the text.
 *
 * @returns {Array<{ text: string, hit: boolean }>}
 */
export function highlightParts(text, query) {
  const value = String(text ?? '');
  const needle = String(query ?? '').trim().replace(/\s+/g, ' ');
  if (!value) return [];
  if (!needle) return [{ text: value, hit: false }];

  const haystack = value.toLowerCase();
  const find = needle.toLowerCase();
  // Lower-casing can change a string's length in a few scripts; then the
  // positions would not line up, so show the text plain rather than wrong.
  if (haystack.length !== value.length) return [{ text: value, hit: false }];

  const parts = [];
  let from = 0;
  for (let at = haystack.indexOf(find); at !== -1; at = haystack.indexOf(find, from)) {
    if (at > from) parts.push({ text: value.slice(from, at), hit: false });
    parts.push({ text: value.slice(at, at + find.length), hit: true });
    from = at + find.length;
  }
  if (from < value.length) parts.push({ text: value.slice(from), hit: false });
  return parts;
}

/** Folder ids kept open across reloads; anything unreadable counts as none. */
export function readOpenFolders(raw) {
  try {
    const value = JSON.parse(raw || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
