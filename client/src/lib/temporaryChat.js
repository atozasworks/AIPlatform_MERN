/**
 * Temporary chats: a chat that is not kept. It never appears in the chat list,
 * folders or search, and the server erases it when the user leaves it.
 *
 * The server needs the chat while it is in use (the answer is generated from
 * it), so its id is remembered for this browser tab only. If the page is
 * reloaded or reopened before the chat was erased, the id is found again here
 * and the chat is erased then.
 */

/** sessionStorage key: one per tab, gone when the tab is closed. */
export const TEMPORARY_CHAT_KEY = 'atozas:temporary-chat';

const CHAT_ID = /^[a-f\d]{24}$/i;

/** Notes the temporary chat this tab is using. Never throws. */
export function rememberTemporaryChat(storage, id) {
  if (!CHAT_ID.test(String(id || ''))) return;
  try {
    storage?.setItem(TEMPORARY_CHAT_KEY, String(id));
  } catch {
    /* storage unavailable: the server clears the chat out later instead */
  }
}

/** Forgets the noted chat; with `id`, only if that is the one noted. */
export function forgetTemporaryChat(storage, id = null) {
  try {
    if (id && storage?.getItem(TEMPORARY_CHAT_KEY) !== String(id)) return;
    storage?.removeItem(TEMPORARY_CHAT_KEY);
  } catch {
    /* nothing to forget */
  }
}

/** The temporary chat an earlier load of this tab left behind, or null. */
export function leftoverTemporaryChat(storage) {
  try {
    const id = storage?.getItem(TEMPORARY_CHAT_KEY);
    return CHAT_ID.test(String(id || '')) ? String(id) : null;
  } catch {
    return null;
  }
}

/** What the user is told about a temporary chat, in one place. */
export const TEMPORARY_CHAT_NOTE =
  'This chat is not saved. It will not appear in your history, folders or search, and it is erased when you start a new chat, open another chat or close this page.';
