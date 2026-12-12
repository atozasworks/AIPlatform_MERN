/** Parent key for sibling grouping (null/undefined → root). */
export function parentKey(parentMessage) {
  return parentMessage ? String(parentMessage) : 'root';
}

/** User-message siblings that share the same parent (edit versions). */
export function getUserSiblings(allMessages, message) {
  const key = parentKey(message.parentMessage);
  return allMessages
    .filter((m) => m.role === 'user' && parentKey(m.parentMessage) === key)
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
}

/** Assistant replies to the same user message (regenerated versions), oldest first. */
export function getAssistantSiblings(allMessages, userMessageId) {
  const key = String(userMessageId);
  return allMessages
    .filter((m) => m.role === 'assistant' && String(m.parentMessage) === key)
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
}

/**
 * Linearize the active branch for display.
 *
 * `branchChoices` holds the version picked at each fork:
 *   - edited prompts:      parentKey of the user message → chosen user message id
 *   - regenerated answers: the user message id           → chosen assistant id
 * The two never collide: the first kind is keyed by an assistant id or 'root',
 * the second by a user id.
 *
 * Defaults to the latest sibling at each fork.
 */
export function buildDisplayPath(allMessages, branchChoices = {}) {
  const path = [];
  let parentId = null;

  while (true) {
    const key = parentKey(parentId);
    const siblings = allMessages
      .filter((m) => m.role === 'user' && parentKey(m.parentMessage) === key)
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

    if (!siblings.length) break;

    const preferred = branchChoices[key];
    const user =
      (preferred && siblings.find((s) => String(s.id) === String(preferred))) ||
      siblings[siblings.length - 1];

    const versionIndex = siblings.findIndex((s) => String(s.id) === String(user.id));
    path.push({
      ...user,
      versions: siblings,
      versionIndex: versionIndex < 0 ? siblings.length - 1 : versionIndex,
      versionCount: siblings.length,
    });

    const assistants = getAssistantSiblings(allMessages, user.id);
    if (!assistants.length) break;

    const preferredReply = branchChoices[String(user.id)];
    const assistant =
      (preferredReply && assistants.find((a) => String(a.id) === String(preferredReply))) ||
      assistants[assistants.length - 1];

    path.push({
      ...assistant,
      versionIndex: assistants.findIndex((a) => String(a.id) === String(assistant.id)),
      versionCount: assistants.length,
    });
    parentId = assistant.id;
  }

  return path;
}
