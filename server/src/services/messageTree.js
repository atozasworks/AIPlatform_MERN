/**
 * Pure helpers over a conversation's message tree.
 *
 * A conversation is a tree, not a list: editing a prompt adds a sibling user
 * message under the same parent, and regenerating an answer adds a sibling
 * assistant message under the same user message. Nothing is overwritten, so
 * every earlier version stays reachable.
 *
 * These functions touch no database and take messages already mapped with
 * `withId` (string `id`, string `parentMessage`).
 */

function idOf(message) {
  return String(message.id || message._id);
}

export function parentKey(parentMessage) {
  return parentMessage ? String(parentMessage) : 'root';
}

/** Walk the latest (or choice-selected) branch from root → leaf. */
export function buildActivePath(messages, branchChoices = {}) {
  const path = [];
  let parentId = null;

  while (true) {
    const key = parentKey(parentId);
    const siblings = messages
      .filter(
        (m) =>
          m.role === 'user' &&
          parentKey(m.parentMessage) === key &&
          m.status !== 'error',
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (!siblings.length) break;

    const preferred = branchChoices[key];
    const user =
      (preferred && siblings.find((s) => idOf(s) === String(preferred))) ||
      siblings[siblings.length - 1];

    path.push(user);

    const userId = idOf(user);
    const assistants = messages
      .filter(
        (m) =>
          m.role === 'assistant' &&
          String(m.parentMessage) === userId &&
          m.status !== 'error',
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    if (!assistants.length) break;
    const assistant = assistants[assistants.length - 1];
    path.push(assistant);
    parentId = idOf(assistant);
  }

  return path;
}

/**
 * True for chats saved before messages were linked into a tree: every user
 * message sits at the root and no assistant points at a parent. Such a chat is
 * one straight line, and must not be read as a set of edit versions.
 *
 * A root-level edit also produces a second root user message, so a parent
 * pointer anywhere else is what tells the two apart.
 */
export function isUnlinkedLinearHistory(messages) {
  const rootUsers = messages.filter((m) => m.role === 'user' && !m.parentMessage);
  if (rootUsers.length <= 1) return false;
  if (messages.some((m) => m.role === 'assistant' && m.parentMessage)) return false;
  return !messages.some((m) => m.role === 'user' && m.parentMessage);
}

/**
 * The messages a read-only shared link shows: one straight conversation.
 *
 * Without this, a chat with an edited prompt or a regenerated answer would list
 * every version one after another — the same question followed by two answers.
 * The link shows the newest version at each fork instead.
 *
 * Answers that are unfinished or failed are skipped before the path is chosen,
 * so a reply being regenerated right now falls back to the last finished one.
 * Private messages stay in the tree while the path is walked (removing them
 * first would cut the chain in two) and are dropped from the result.
 */
export function selectSharedPath(messages) {
  const finished = messages.filter(
    (m) => !['pending', 'streaming', 'error'].includes(m.status),
  );
  const ordered = isUnlinkedLinearHistory(finished)
    ? [...finished].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    : buildActivePath(finished);
  return ordered.filter((m) => !m.isPrivate);
}
