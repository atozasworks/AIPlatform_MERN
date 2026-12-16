import crypto from 'node:crypto';
import { customAlphabet } from 'nanoid';

import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { AppError } from '../utils/AppError.js';
import { aiGateway } from './ai/AIGateway.js';
import { isValidProfile } from './ai/prompts.js';
import { env } from '../config/env.js';
import { buildActivePath, selectSharedPath } from './messageTree.js';
import { getOwnedFolder } from './folder.service.js';
import { escapeRegExp, makeSnippet, visibleMessageText } from './conversationSearch.js';

// Re-exported: the stream controller imports the path builder from here.
export { buildActivePath };

/**
 * Temporary chats are kept only while they are in use: they are left out of
 * the chat list and of search, cannot be pinned, archived, filed, shared or
 * marked private, and are erased for good (not soft-deleted) when the user
 * leaves them. One that was left behind, say by a closed browser, is erased
 * once it has been idle this long.
 */
export const TEMPORARY_CHAT_TTL_MS = 24 * 60 * 60 * 1000;

/** Matches the chats that are kept: all but the temporary ones. */
const KEPT = { temporary: { $ne: true } };

function refuseForTemporary(conversation, action) {
  if (!conversation.temporary) return;
  throw new AppError(400, `A temporary chat cannot be ${action}.`, { code: 'TEMPORARY_CHAT' });
}

// Unambiguous alphabet (no 0/O/1/I) for a human-copyable, unique private code.
const generatePrivateCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 12);

/** Lean docs only have `_id`; map to `id` so the client matches mongoose toJSON. */
export function withId(doc) {
  if (!doc) return doc;
  const { _id, __v, ...rest } = doc;
  const out = { id: String(_id), ...rest };
  if (out.parentMessage) out.parentMessage = String(out.parentMessage);
  if (out.user) out.user = String(out.user);
  if (out.conversation) out.conversation = String(out.conversation);
  return out;
}

/**
 * Older linear chats stored every user message with parentMessage=null.
 * Repair them into a proper chain so edit-branches don't collide.
 *
 * Must NOT run on modern edit-sibling trees: a root-level edit creates a second
 * user message that also has parentMessage=null (ChatGPT-style versions). The
 * previous heuristic treated that as "broken linear history" and rewrote the
 * edited prompt to hang off the first assistant — which collapsed versions and
 * made a second edit of the same chat fail or look like a one-shot option.
 */
async function repairLinearParents(conversationId, msgs) {
  const rootUsers = msgs.filter((m) => m.role === 'user' && !m.parentMessage);
  if (rootUsers.length <= 1) return msgs;

  // Any assistant that already points at a user means the tree is using the
  // modern parent chain (including edit branches). Leave roots alone.
  const hasModernParents = msgs.some((m) => m.role === 'assistant' && m.parentMessage);
  if (hasModernParents) return msgs;

  const branched = msgs.filter((m) => m.role === 'user' && m.parentMessage);
  if (branched.length > 0) return msgs;

  const sorted = [...msgs].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  let lastAssistantId = null;
  const ops = [];

  for (const m of sorted) {
    if (m.role === 'user' && !m.parentMessage && lastAssistantId) {
      ops.push({
        updateOne: {
          filter: { _id: m._id },
          update: { $set: { parentMessage: lastAssistantId } },
        },
      });
      m.parentMessage = lastAssistantId;
    }
    if (m.role === 'assistant') {
      lastAssistantId = m._id;
      if (!m.parentMessage) {
        // Find preceding user in sorted list
        const idx = sorted.indexOf(m);
        for (let i = idx - 1; i >= 0; i -= 1) {
          if (sorted[i].role === 'user') {
            if (!m.parentMessage) {
              ops.push({
                updateOne: {
                  filter: { _id: m._id },
                  update: { $set: { parentMessage: sorted[i]._id } },
                },
              });
              m.parentMessage = sorted[i]._id;
            }
            break;
          }
        }
      }
    }
  }

  if (ops.length) await Message.bulkWrite(ops);
  return msgs;
}

/**
 * Conversation + message data access. Every query is scoped by `user` so users
 * can never read or mutate another user's data (§21 cross-user isolation).
 */
export async function createConversation(userId, input = {}) {
  const { provider, model } = aiGateway.resolve({ provider: input.provider, model: input.model });
  return Conversation.create({
    user: userId,
    title: input.title || 'New chat',
    provider: provider.id,
    model,
    profile: isValidProfile(input.profile) ? input.profile : env.ai.defaultProfile,
    retrievalEnabled: input.retrievalEnabled !== false,
    systemPrompt: input.systemPrompt || '',
    temporary: Boolean(input.temporary),
  });
}

export async function getOwnedConversation(userId, conversationId) {
  const convo = await Conversation.findOne({
    _id: conversationId,
    user: userId,
    deletedAt: null,
  });
  if (!convo) throw AppError.notFound('Conversation not found');
  return convo;
}

export async function listConversations(
  userId,
  { search, archived, folder, cursor, limit = 25 } = {},
) {
  const query = { user: userId, deletedAt: null, ...KEPT };
  if (archived === 'true') query.archived = true;
  else if (archived === 'false') query.archived = { $ne: true };
  // 'none' = not in any folder (null also matches chats saved before folders
  // existed, which have no such field); an id = the chats filed in that folder.
  const inFolder = Boolean(folder) && folder !== 'none';
  if (folder === 'none') query.folder = null;
  else if (inFolder) query.folder = String(folder);
  if (search) query.$text = { $search: search };
  // Cursor = lastMessageAt ISO string of the last item from the previous page.
  if (cursor) query.lastMessageAt = { $lt: new Date(cursor) };

  const items = await Conversation.find(query)
    // Inside a folder the order is by date alone, so the date cursor pages it
    // without skipping or repeating a chat.
    .sort(inFolder ? { lastMessageAt: -1 } : { pinned: -1, lastMessageAt: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = items.length > limit;
  const page = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore ? page[page.length - 1].lastMessageAt : null;
  return { items: page.map(withId), nextCursor, hasMore };
}

export async function getMessages(userId, conversationId) {
  await getOwnedConversation(userId, conversationId);
  let msgs = await Message.find({ conversation: conversationId, deletedAt: null })
    .sort({ createdAt: 1 })
    .lean();
  msgs = await repairLinearParents(conversationId, msgs);
  return msgs.map(withId);
}

export async function updateConversation(userId, conversationId, patch) {
  const convo = await getOwnedConversation(userId, conversationId);
  if (['pinned', 'archived', 'folder', 'tags'].some((key) => key in patch)) {
    refuseForTemporary(convo, 'pinned, archived, tagged or put in a folder');
  }
  // A chat can only be filed in a folder of the same user.
  if (patch.folder) await getOwnedFolder(userId, patch.folder);
  Object.assign(convo, patch);
  if (patch.archived === true) convo.pinned = false;
  await convo.save();
  return convo;
}

/** How many matching messages are looked at for one search (newest first). */
const SEARCH_MESSAGE_SCAN = 300;

function toSearchResult(convo, match) {
  return {
    id: String(convo._id),
    title: convo.title,
    folder: convo.folder || null,
    archived: Boolean(convo.archived),
    pinned: Boolean(convo.pinned),
    lastMessageAt: convo.lastMessageAt,
    match,
  };
}

/**
 * Finds the user's chats whose title or messages contain `q` (plain text,
 * case-insensitive, any language).
 *
 * Looked at: the titles of all the user's chats, archived ones included, and
 * the text a person sees in the chat. Left out: temporary chats, deleted chats
 * and messages,
 * private messages, answers that failed or never finished, and the hidden
 * text of attached files.
 *
 * One result per chat. Chats matched by title come first, then by date.
 */
export async function searchConversations(userId, { q, limit = 20 } = {}) {
  const query = String(q || '').trim();
  if (query.length < 2) return [];
  const pattern = new RegExp(escapeRegExp(query), 'i');
  const FIELDS = 'title folder archived pinned lastMessageAt';
  const owned = { user: userId, deletedAt: null };

  const [titleHits, messageHits] = await Promise.all([
    Conversation.find({ ...owned, ...KEPT, title: pattern })
      .sort({ lastMessageAt: -1 })
      .limit(limit)
      .select(FIELDS)
      .lean(),
    Message.find({
      ...owned,
      isPrivate: { $ne: true },
      role: { $in: ['user', 'assistant'] },
      status: { $in: ['complete', 'stopped'] },
      content: pattern,
    })
      .sort({ createdAt: -1 })
      .limit(SEARCH_MESSAGE_SCAN)
      .select('conversation role content')
      .maxTimeMS(4000)
      .lean(),
  ]);

  // Newest matching message per chat, judged on the text a person can see.
  const messageMatch = new Map();
  for (const m of messageHits) {
    const key = String(m.conversation);
    if (messageMatch.has(key)) continue;
    const snippet = makeSnippet(visibleMessageText(m.role, m.content), query);
    if (!snippet) continue;
    messageMatch.set(key, { in: 'message', messageId: String(m._id), role: m.role, snippet });
  }

  const results = new Map();
  for (const convo of titleHits) {
    const inMessage = messageMatch.get(String(convo._id));
    results.set(
      String(convo._id),
      toSearchResult(convo, {
        in: 'title',
        messageId: inMessage?.messageId || null,
        role: inMessage?.role || null,
        snippet: inMessage?.snippet || null,
      }),
    );
  }

  const messageOnly = [...messageMatch.keys()].filter((id) => !results.has(id));
  if (messageOnly.length) {
    const convos = await Conversation.find({ ...owned, ...KEPT, _id: { $in: messageOnly } })
      .select(FIELDS)
      .lean();
    for (const convo of convos) {
      results.set(String(convo._id), toSearchResult(convo, messageMatch.get(String(convo._id))));
    }
  }

  return [...results.values()]
    .sort((a, b) => {
      if ((a.match.in === 'title') !== (b.match.in === 'title')) return a.match.in === 'title' ? -1 : 1;
      return new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0);
    })
    .slice(0, limit);
}

/**
 * Deletes a chat. A saved chat is soft-deleted, as before. A temporary chat was
 * never meant to be kept, so it and its messages are erased for good.
 */
export async function softDeleteConversation(userId, conversationId) {
  const convo = await getOwnedConversation(userId, conversationId);
  if (convo.temporary) {
    await eraseConversations([convo._id]);
    return convo;
  }
  convo.deletedAt = new Date();
  await convo.save();
  await Message.updateMany(
    { conversation: conversationId, deletedAt: null },
    { deletedAt: new Date() },
  );
  return convo;
}

/** Removes chats and all their messages from the database. Not undoable. */
async function eraseConversations(ids) {
  if (!ids.length) return 0;
  await Message.deleteMany({ conversation: { $in: ids } });
  const { deletedCount } = await Conversation.deleteMany({ _id: { $in: ids }, temporary: true });
  return deletedCount || 0;
}

/**
 * Erases temporary chats that were left behind (a closed browser, a lost
 * connection) and have been idle for `olderThanMs`. With `userId`, only that
 * user's. Chats that are not temporary are never touched.
 *
 * @returns {Promise<number>} how many chats were erased
 */
export async function purgeStaleTemporaryChats({
  userId = null,
  olderThanMs = TEMPORARY_CHAT_TTL_MS,
  now = Date.now(),
  limit = 500,
} = {}) {
  const stale = await Conversation.find({
    temporary: true,
    lastMessageAt: { $lt: new Date(now - olderThanMs) },
    ...(userId ? { user: userId } : {}),
  })
    .select('_id')
    .limit(limit)
    .lean();
  return eraseConversations(stale.map((c) => c._id));
}

/** Creates (or returns) a read-only share token for an owned conversation. */
export async function enableConversationShare(userId, conversationId) {
  const convo = await getOwnedConversation(userId, conversationId);
  refuseForTemporary(convo, 'shared');
  if (!convo.shareToken) {
    convo.shareToken = crypto.randomBytes(24).toString('hex');
    await convo.save();
  }
  return convo;
}

export async function disableConversationShare(userId, conversationId) {
  const convo = await getOwnedConversation(userId, conversationId);
  convo.shareToken = null;
  await convo.save();
  return convo;
}

/**
 * Public read of a shared conversation (no auth). Private messages are omitted.
 */
export async function getSharedConversation(token) {
  const shareToken = String(token || '').trim();
  if (!/^[a-f0-9]{32,64}$/i.test(shareToken)) {
    throw AppError.notFound('Shared chat not found');
  }
  const convo = await Conversation.findOne({
    shareToken,
    deletedAt: null,
  }).lean();
  if (!convo) throw AppError.notFound('Shared chat not found');

  // Private and unfinished messages are loaded too: they are needed to follow
  // the tree, and selectSharedPath leaves them out of what is returned.
  const all = await Message.find({
    conversation: convo._id,
    deletedAt: null,
    role: { $in: ['user', 'assistant'] },
  })
    .sort({ createdAt: 1 })
    .select('role content attachments status createdAt parentMessage isPrivate')
    .lean();

  // One straight conversation: the newest version at each edit or regenerate.
  const msgs = selectSharedPath(all.map(withId));

  const messages = msgs
    .filter((m) => m.role === 'user' || (m.content && String(m.content).trim()))
    .map((m) => ({
      id: String(m.id),
      role: m.role,
      content: m.content || '',
      attachments: Array.isArray(m.attachments) ? m.attachments : [],
      status: m.status || 'complete',
      createdAt: m.createdAt,
    }));

  return {
    session: {
      id: String(convo._id),
      title: convo.title,
      createdAt: convo.createdAt,
      lastMessageAt: convo.lastMessageAt,
    },
    messages,
  };
}

/**
 * Validates a user message for edit and returns its parent so the client can
 * create a sibling branch (ChatGPT-style versions) instead of deleting history.
 */
export async function prepareMessageEdit(userId, conversationId, messageId) {
  await getOwnedConversation(userId, conversationId);
  const target = await Message.findOne({
    _id: messageId,
    conversation: conversationId,
    user: userId,
    deletedAt: null,
  }).lean();
  if (!target) throw AppError.notFound('Message not found');
  if (target.role !== 'user') {
    throw AppError.badRequest('Only user messages can be edited');
  }
  return {
    messageId: String(target._id),
    parentMessageId: target.parentMessage ? String(target.parentMessage) : null,
  };
}

/**
 * Returns the user message whose answer is to be regenerated.
 *
 * Regenerating adds another assistant reply under the same user message, so
 * the target must be a user message the caller owns in this conversation.
 */
export async function getRegenerateTarget(userId, conversationId, userMessageId) {
  const target = await Message.findOne({
    _id: userMessageId,
    conversation: conversationId,
    user: userId,
    deletedAt: null,
  });
  if (!target) throw AppError.notFound('Message not found');
  if (target.role !== 'user') {
    throw AppError.badRequest('Only the answer to a user message can be regenerated');
  }
  return target;
}

/**
 * Records the owner's rating of an assistant reply: 'like', 'dislike', or null
 * to clear it. Only answers are rated; a rating on the user's own prompt would
 * mean nothing.
 */
export async function setMessageFeedback(userId, conversationId, messageId, feedback) {
  await getOwnedConversation(userId, conversationId);

  const message = await Message.findOne({
    _id: messageId,
    conversation: conversationId,
    user: userId,
    deletedAt: null,
  });
  if (!message) throw AppError.notFound('Message not found');
  if (message.role !== 'assistant') {
    throw AppError.badRequest('Only assistant replies can be rated');
  }

  message.feedback = feedback;
  await message.save();
  return message;
}

/** Reserves a private code that no other message currently holds. */
async function reserveUniquePrivateCode(attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    const code = generatePrivateCode();
    // eslint-disable-next-line no-await-in-loop
    const clash = await Message.exists({ privateCode: code });
    if (!clash) return code;
  }
  throw new AppError(500, 'Could not generate a unique private code. Please try again.', {
    code: 'PRIVATE_CODE_GENERATION_FAILED',
  });
}

/**
 * Marks a single (owned) message private and links a randomly generated unique
 * code to it. Idempotent: re-marking an already-private message keeps its code.
 * The code is a reference/receipt (emailed by the controller), not an access
 * gate — the message remains readable to its owner.
 */
export async function setMessagePrivate(userId, conversationId, messageId) {
  // The private code is emailed as a lasting receipt; a temporary chat is not kept.
  refuseForTemporary(await getOwnedConversation(userId, conversationId), 'marked private');

  const message = await Message.findOne({
    _id: messageId,
    conversation: conversationId,
    user: userId,
    deletedAt: null,
  });
  if (!message) throw AppError.notFound('Message not found');

  if (!message.isPrivate || !message.privateCode) {
    message.isPrivate = true;
    message.privateCode = await reserveUniquePrivateCode();
    message.privateCodeSentAt = null;
    await message.save();
  }

  return message;
}

/**
 * Returns the branch ending at `leafMessageId` split into prior turns and the
 * current one, without a system prompt. The LLM worker owns prompt assembly and
 * token budgeting, so it needs the raw history rather than a ready-made array.
 *
 * @returns {Promise<{ history: Array<{role:string,content:string}>, currentTurn: object|null }>}
 */
export async function getBranchHistory(conversation, { leafMessageId } = {}) {
  const turns = await buildProviderMessages(conversation, {
    leafMessageId,
    includeSystemPrompt: false,
  });
  const currentTurn = turns.length ? turns[turns.length - 1] : null;
  return { history: turns.slice(0, -1), currentTurn };
}

/** Builds provider history along the branch ending at `leafMessageId` (inclusive). */
export async function buildProviderMessages(conversation, { leafMessageId, includeSystemPrompt = true } = {}) {
  let history = await Message.find({
    conversation: conversation._id,
    deletedAt: null,
    status: { $ne: 'error' },
  })
    .sort({ createdAt: 1 })
    .lean();

  history = await repairLinearParents(conversation._id, history);
  const normalized = history.map(withId);

  const path = leafMessageId
    ? pathToMessage(normalized, String(leafMessageId))
    : buildActivePath(normalized);

  const messages = [];
  if (includeSystemPrompt && conversation.systemPrompt) {
    messages.push({ role: 'system', content: conversation.systemPrompt });
  }
  for (const m of path) {
    if (m.role === 'user' || m.role === 'assistant') {
      messages.push({ role: m.role, content: m.content });
    }
  }
  return messages;
}

/** Path from root through the branch that contains `messageId` (inclusive). */
function pathToMessage(messages, messageId) {
  const byId = new Map(messages.map((m) => [String(m.id), m]));
  const target = byId.get(String(messageId));
  if (!target) return buildActivePath(messages);

  const chain = [];
  let cur = target;
  while (cur) {
    chain.unshift(cur);
    cur = cur.parentMessage ? byId.get(String(cur.parentMessage)) : null;
  }
  return chain;
}
