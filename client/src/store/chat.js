import { create } from 'zustand';
import { api } from '../lib/api.js';
import { streamChat, resumeStream } from '../lib/stream.js';
import {
  buildDisplayPath,
  choicesForMessage,
  getAssistantSiblings,
  getUserSiblings,
  parentKey,
} from '../lib/messageTree.js';
import { pickDefaultProfile } from '../lib/settings.js';
import { mergeConversations } from '../lib/chatFolders.js';
import {
  forgetTemporaryChat,
  leftoverTemporaryChat,
  rememberTemporaryChat,
} from '../lib/temporaryChat.js';
import { useAuth } from './auth.js';

/**
 * Chat state: full message tree + branch choices. `messages` is the linearized
 * active path used by the UI (ChatGPT-style version switching).
 *
 * Generation is queued server-side, so the store tracks a lifecycle rather than
 * a boolean: idle → queued → generating → idle. `generation` carries the queue
 * position and job id so the composer can show progress and stop the right job.
 */

/** Phases the UI renders differently. */
export const PHASE = {
  IDLE: 'idle',
  QUEUED: 'queued',
  PREPARING: 'preparing',
  GENERATING: 'generating',
};

const emptyGeneration = {
  phase: PHASE.IDLE,
  jobId: null,
  position: 0,
  queueDepth: 0,
  activeGenerations: 0,
  notice: null,
};

export const useChat = create((set, get) => ({
  conversations: [],
  activeId: null,
  allMessages: [],
  branchChoices: {},
  messages: [],
  profiles: [],
  selectedProvider: 'llamacpp',
  /** The single served model. Not user-selectable; sent so the id is explicit. */
  selectedModel: '',
  modelLabel: '',
  /** `{ available, reason }` — drives the live-web badge in the header. */
  webRetrieval: null,
  selectedProfile: 'balanced',
  /** The server's default answer mode; a new chat starts in it. */
  defaultProfile: 'balanced',
  generation: { ...emptyGeneration },
  /**
   * Derived from `generation.phase` and kept as a plain field rather than a
   * getter: zustand merges state with Object.assign, which would flatten a
   * getter into a stale value on the first update.
   */
  isStreaming: false,
  showArchived: false,
  /** The user's chat folders: `{ id, name, count }`, by name. */
  folders: [],
  /** Per folder id: `{ loaded, loading, hasMore, nextCursor }` for its chats. */
  folderState: {},
  /** A message to scroll to once its chat is on screen (set by search). */
  focusMessageId: null,
  /**
   * True while the chat on screen is a temporary one: not listed, not
   * searchable, erased when the user leaves it. `temporaryId` is its id on the
   * server once the first message was sent (it is never in `conversations`).
   */
  temporary: false,
  temporaryId: null,
  _stream: null,

  _syncPath(allMessages, branchChoices) {
    const messages = buildDisplayPath(allMessages, branchChoices);
    set({ allMessages, branchChoices, messages });
  },

  _setGeneration(patch) {
    set((s) => {
      const generation = { ...s.generation, ...patch };
      return { generation, isStreaming: generation.phase !== PHASE.IDLE };
    });
  },

  _endGeneration(notice = null) {
    set({ generation: { ...emptyGeneration, notice }, isStreaming: false, _stream: null });
  },

  /**
   * Loads the served model and the profile catalogue.
   *
   * The endpoint still returns a list because the provider layer is
   * list-shaped, but ATOZAS serves exactly one chat model, so this takes the
   * server's default and falls back to the first entry rather than offering a
   * choice.
   */
  async loadModels() {
    try {
      const [modelData, profileData] = await Promise.all([
        api.get('/ai/models'),
        api.get('/ai/profiles').catch(() => ({ profiles: [], default: 'balanced' })),
      ]);

      const models = modelData.models || [];
      const chosen = models.find((m) => m.id === modelData.default) || models[0];
      const profiles = profileData.profiles || [];
      // The mode the user picked in Settings wins over the site default,
      // as long as the server still offers it.
      const defaultProfile = pickDefaultProfile(
        profiles,
        useAuth.getState().user?.settings?.defaultProfile,
        profileData.default || 'balanced',
      );
      // If a chat was opened before the catalogue arrived, keep its mode.
      const active = get().conversations.find((c) => c.id === get().activeId);

      set({
        profiles,
        defaultProfile,
        selectedProfile: profiles.some((p) => p.id === active?.profile)
          ? active.profile
          : defaultProfile,
        selectedProvider: chosen?.provider || 'llamacpp',
        selectedModel: chosen?.id || '',
        modelLabel: chosen?.label || '',
        webRetrieval: modelData.webRetrieval || null,
      });
    } catch {
      set({ profiles: [], modelLabel: '', webRetrieval: null });
    }
  },

  async loadConversations({ archived } = {}) {
    const showArchived = archived !== undefined ? archived : get().showArchived;
    const params = new URLSearchParams({ limit: '50' });
    params.set('archived', showArchived ? 'true' : 'false');
    // The main list is the chats outside folders; a folder's chats are loaded
    // when it is opened. The archived view lists every archived chat.
    if (!showArchived) params.set('folder', 'none');
    const { conversations } = await api.get(`/conversations?${params.toString()}`);
    set((s) => {
      // Keep the open chat known even when it is not part of this list (it may
      // be in a folder), so its title and answer mode stay available.
      const open = s.conversations.find((c) => c.id === s.activeId);
      const keepOpen = open && !conversations.some((c) => c.id === open.id);
      return {
        conversations: keepOpen ? mergeConversations(conversations, [open]) : conversations,
        showArchived: Boolean(showArchived),
        // Folder contents are fetched again the next time each is shown.
        folderState: {},
      };
    });
  },

  async loadFolders() {
    const { folders } = await api.get('/folders');
    set({ folders: Array.isArray(folders) ? folders : [] });
  },

  /** Refreshes folder counts after a chat changed; never fails the caller. */
  _refreshFolders() {
    if (!get().folders.length) return;
    get()
      .loadFolders()
      .catch(() => {});
  },

  /** Loads the chats of one folder (or the next page of them) into the list. */
  async loadFolderChats(folderId, { more = false } = {}) {
    const current = get().folderState[folderId] || {};
    if (current.loading) return;
    if (more && !current.hasMore) return;
    const patch = (value) =>
      set((s) => ({
        folderState: { ...s.folderState, [folderId]: { ...s.folderState[folderId], ...value } },
      }));

    patch({ loading: true });
    try {
      const params = new URLSearchParams({ limit: '50', archived: 'false', folder: folderId });
      if (more && current.nextCursor) params.set('cursor', current.nextCursor);
      const data = await api.get(`/conversations?${params.toString()}`, { withMeta: true });
      set((s) => ({ conversations: mergeConversations(s.conversations, data.conversations) }));
      patch({
        loaded: true,
        loading: false,
        failed: false,
        hasMore: Boolean(data.meta?.hasMore),
        nextCursor: data.meta?.nextCursor || null,
      });
    } catch (err) {
      patch({ loaded: true, loading: false, failed: true });
      throw err;
    }
  },

  async createFolder(name) {
    const { folder } = await api.post('/folders', { name });
    await get().loadFolders();
    return folder;
  },

  async renameFolder(id, name) {
    const { folder } = await api.patch(`/folders/${id}`, { name });
    await get().loadFolders();
    return folder;
  },

  /** Deletes a folder; its chats are kept and go back to the main list. */
  async deleteFolder(id) {
    await api.delete(`/folders/${id}`);
    set((s) => {
      const { [id]: _gone, ...folderState } = s.folderState;
      return {
        folders: s.folders.filter((f) => f.id !== id),
        folderState,
        conversations: s.conversations.map((c) => (c.folder === id ? { ...c, folder: null } : c)),
      };
    });
    // Chats of that folder that were never loaded now belong in the main list.
    if (!get().showArchived) await get().loadConversations();
  },

  /** Files a chat in a folder, or takes it out of one (`folderId` null). */
  async moveConversation(id, folderId) {
    return get().updateConversation(id, { folder: folderId || null });
  },

  /** Chats whose title or messages contain `q`. Nothing is kept in the store. */
  async searchChats(q) {
    const { results } = await api.get(`/conversations/search?q=${encodeURIComponent(q)}`);
    return Array.isArray(results) ? results : [];
  },

  clearFocusMessage() {
    if (get().focusMessageId) set({ focusMessageId: null });
  },

  setShowArchived(showArchived) {
    set({ showArchived: Boolean(showArchived) });
  },

  async updateConversation(id, patch) {
    const { conversation } = await api.patch(`/conversations/${id}`, patch);
    const archivedView = get().showArchived;
    if (typeof patch.archived === 'boolean' && patch.archived !== archivedView) {
      set((s) => ({
        conversations: s.conversations.filter((c) => c.id !== id),
        ...(s.activeId === id
          ? { activeId: null, allMessages: [], branchChoices: {}, messages: [] }
          : {}),
      }));
      get()._refreshFolders();
      return conversation;
    }
    set((s) => {
      const conversations = s.conversations
        .map((c) => (c.id === id ? { ...c, ...conversation } : c))
        .sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0);
        });
      return { conversations };
    });
    if ('folder' in patch) get()._refreshFolders();
    return conversation;
  },

  /**
   * Cancels any in-flight generation so switching chats / starting a new one
   * does not leave the previous job burning CPU in the background.
   */
  async _stopActiveGeneration() {
    const stream = get()._stream;
    if (stream) {
      try {
        await stream.cancel();
      } catch {
        // Navigation must still proceed if the cancel request fails.
      }
    }
    if (get().generation.phase !== PHASE.IDLE || get()._stream) {
      get()._endGeneration();
    }
  },

  /**
   * Opens a blank draft canvas. Does NOT create a server conversation — that
   * happens on the first send so empty "New chat" shells never clutter history.
   */
  async newConversation() {
    await get()._stopActiveGeneration();
    // "New chat" always starts a normal chat; a temporary one ends here.
    get()._discardTemporary();
    set({
      activeId: null,
      allMessages: [],
      branchChoices: {},
      messages: [],
      // A mode chosen for one chat should not silently carry into the next.
      selectedProfile: get().defaultProfile,
    });
    return null;
  },

  /**
   * Leaves temporary mode and erases the temporary chat on the server, if one
   * was started. The request is not awaited by callers that are navigating:
   * the server also clears out any temporary chat that was left behind.
   */
  _discardTemporary() {
    const id = get().temporaryId;
    if (get().temporary || id) set({ temporary: false, temporaryId: null });
    if (!id) return Promise.resolve();
    forgetTemporaryChat(sessionStorage, id);
    sessionStorage.removeItem(`atozas:job:${id}`);
    return api.delete(`/conversations/${id}`).catch(() => {});
  },

  /**
   * Turns temporary chat on or off. Either way the user gets a blank chat: a
   * saved chat is never turned into a temporary one, or the other way round.
   */
  async setTemporary(on) {
    const want = Boolean(on);
    if (want === get().temporary) return;
    // A blank chat with nothing sent yet only needs the switch flipped.
    const blank = !get().activeId && get().allMessages.length === 0;
    if (!blank) await get().newConversation();
    set({ temporary: want });
  },

  /** Erases the temporary chat and waits for it, e.g. before signing out. */
  async endTemporaryChat() {
    if (!get().temporary && !get().temporaryId) return;
    await get()._stopActiveGeneration();
    const erased = get()._discardTemporary();
    set({ activeId: null, allMessages: [], branchChoices: {}, messages: [] });
    await erased;
  },

  /**
   * Erases a temporary chat that an earlier load of this tab left behind (the
   * page was reloaded or closed before it could be erased).
   */
  clearLeftoverTemporaryChat() {
    const id = leftoverTemporaryChat(sessionStorage);
    if (!id || id === get().temporaryId) return;
    forgetTemporaryChat(sessionStorage, id);
    api.delete(`/conversations/${id}`).catch(() => {});
  },

  /** The page is closing: ask the server to erase the temporary chat now. */
  eraseTemporaryOnExit() {
    const id = get().temporaryId;
    if (id) api.deleteOnExit(`/conversations/${id}`);
  },

  /**
   * The browser brought this page back from its back/forward cache after
   * `eraseTemporaryOnExit` ran: the chat on screen no longer exists.
   */
  dropErasedTemporaryChat() {
    const id = get().temporaryId;
    if (!id) return;
    forgetTemporaryChat(sessionStorage, id);
    sessionStorage.removeItem(`atozas:job:${id}`);
    get()._endGeneration();
    set({
      temporaryId: null,
      ...(get().activeId === id
        ? { activeId: null, allMessages: [], branchChoices: {}, messages: [] }
        : {}),
    });
  },

  /**
   * The answer mode a conversation was last used with. Falls back to the
   * default when the server no longer offers that mode (for example "Live web"
   * after web retrieval is switched off).
   */
  _profileFor(conversation) {
    const { profiles, defaultProfile } = get();
    return profiles.some((p) => p.id === conversation?.profile)
      ? conversation.profile
      : defaultProfile;
  },

  /** Persist a conversation the first time the user actually sends a message. */
  async _ensureConversation() {
    let activeId = get().activeId;
    if (activeId) return activeId;

    const temporary = get().temporary;
    const { conversation } = await api.post('/conversations', {
      provider: get().selectedProvider,
      model: get().selectedModel || undefined,
      profile: get().selectedProfile,
      ...(temporary ? { temporary: true } : {}),
    });
    if (temporary) {
      // Kept out of `conversations`, so the sidebar never shows it.
      rememberTemporaryChat(sessionStorage, conversation.id);
      set({ activeId: conversation.id, temporaryId: conversation.id });
      return conversation.id;
    }
    set((s) => ({
      conversations: [conversation, ...s.conversations.filter((c) => c.id !== conversation.id)],
      activeId: conversation.id,
    }));
    return conversation.id;
  },

  /**
   * Opens a chat. `focusMessageId` (from search) shows the version of the chat
   * that message is on and scrolls to it.
   */
  async openConversation(id, { focusMessageId = null } = {}) {
    // Leaving the current chat (or opening another) must cancel its job.
    if (get().activeId !== id) {
      await get()._stopActiveGeneration();
      // Opening a saved chat ends a temporary one.
      get()._discardTemporary();
    }
    const conversation = get().conversations.find((c) => c.id === id);
    set({
      activeId: id,
      allMessages: [],
      branchChoices: {},
      messages: [],
      focusMessageId: null,
      // Show the mode this chat was last answered in.
      selectedProfile: get()._profileFor(conversation),
    });
    // A chat reached through search may not be in the loaded list yet (it is
    // older, archived, or in a folder that was not opened): fetch its details
    // so its title and answer mode are known like any other chat's.
    if (!conversation) {
      api
        .get(`/conversations/${id}`)
        .then(({ conversation: found }) => {
          if (!found) return;
          set((s) => ({
            conversations: mergeConversations(s.conversations, [found]),
            ...(s.activeId === id ? { selectedProfile: get()._profileFor(found) } : {}),
          }));
        })
        .catch(() => {});
    }
    const { messages } = await api.get(`/conversations/${id}/messages`);
    if (get().activeId !== id) return;
    const onPath = focusMessageId && messages.some((m) => m.id === focusMessageId);
    get()._syncPath(messages, onPath ? choicesForMessage(messages, focusMessageId) : {});
    if (onPath) set({ focusMessageId });
  },

  /**
   * Mark a message private: the server links a unique code to it and emails the
   * code to the user as a receipt. Updates the local message with the code.
   */
  async markMessagePrivate(messageId) {
    if (String(messageId).startsWith('tmp-')) return null;
    const activeId = get().activeId;
    if (!activeId) return null;

    const { message, emailDelivered } = await api.post(
      `/conversations/${activeId}/messages/${messageId}/private`,
    );

    const next = get().allMessages.map((m) =>
      m.id === messageId
        ? {
            ...m,
            isPrivate: true,
            privateCode: message.privateCode,
            privateCodeSentAt: message.privateCodeSentAt,
          }
        : m,
    );
    get()._syncPath(next, get().branchChoices);

    return { privateCode: message.privateCode, emailDelivered };
  },

  async deleteConversation(id) {
    if (get().activeId === id) {
      await get()._stopActiveGeneration();
    }
    await api.delete(`/conversations/${id}`);
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      ...(s.activeId === id
        ? { activeId: null, allMessages: [], branchChoices: {}, messages: [] }
        : {}),
    }));
    get()._refreshFolders();
  },

  async shareConversation(id) {
    const { shareToken, conversation } = await api.post(`/conversations/${id}/share`, {});
    if (conversation) {
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === id ? { ...c, ...conversation } : c,
        ),
      }));
    }
    const url = `${window.location.origin}/share/${shareToken}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* UI still shows the URL */
    }
    return { shareToken, url };
  },

  setProvider(provider, model) {
    set({ selectedProvider: provider, selectedModel: model || '' });
  },

  setProfile(profile) {
    set({ selectedProfile: profile });
  },

  dismissNotice() {
    get()._setGeneration({ notice: null });
  },

  /** Stop Generation — cancels server-side so the worker frees its slot. */
  async stopStreaming() {
    const stream = get()._stream;
    if (!stream) return;
    get()._setGeneration({ phase: PHASE.GENERATING, notice: null });
    await stream.cancel();
  },

  /**
   * Switch to another version (`< 1/2 >`): an edited prompt for a user message,
   * a regenerated answer for an assistant message.
   */
  selectVersion(messageId, direction) {
    const { allMessages, branchChoices } = get();
    const msg = allMessages.find((m) => m.id === messageId);
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) return;

    // Prompt versions share a parent; answer versions share a user message.
    const isUser = msg.role === 'user';
    const key = isUser ? parentKey(msg.parentMessage) : String(msg.parentMessage);
    const siblings = isUser
      ? getUserSiblings(allMessages, msg)
      : getAssistantSiblings(allMessages, msg.parentMessage);

    const idx = siblings.findIndex((s) => s.id === messageId);
    if (idx < 0) return;

    const next = idx + direction;
    if (next < 0 || next >= siblings.length) return;

    const nextChoices = { ...branchChoices, [key]: siblings[next].id };
    // Forget choices made on branches that are no longer on screen, so coming
    // back to them later shows their newest version again.
    const path = buildDisplayPath(allMessages, nextChoices);
    const keep = new Set(['root', ...path.map((m) => String(m.id))]);
    const pruned = Object.fromEntries(Object.entries(nextChoices).filter(([k]) => keep.has(k)));
    get()._syncPath(allMessages, pruned);
  },

  /**
   * Answer the same prompt again. The new reply is saved beside the earlier
   * ones (`< 1/2 >`), so nothing is lost. Works on any reply in the chat, and
   * doubles as "retry" for a reply that failed.
   */
  async regenerateMessage(assistantMessageId) {
    if (get().generation.phase !== PHASE.IDLE) return;
    const reply = get().allMessages.find((m) => m.id === assistantMessageId);
    if (!reply || reply.role !== 'assistant' || !reply.parentMessage) return;

    const prompt = get().allMessages.find((m) => m.id === reply.parentMessage);
    // The prompt must be saved on the server before it can be answered again.
    if (!prompt || String(prompt.id).startsWith('tmp-')) return;

    await get().sendMessage(prompt.content, { regenerateOf: prompt.id });
  },

  /**
   * Rate a reply 👍 / 👎; `null` clears the rating. Shown at once and rolled
   * back if the server refuses it.
   */
  async setFeedback(messageId, feedback) {
    if (String(messageId).startsWith('tmp-')) return;
    const activeId = get().activeId;
    const current = get().allMessages.find((m) => m.id === messageId);
    if (!activeId || !current) return;

    const apply = (value) => {
      const next = get().allMessages.map((m) =>
        m.id === messageId ? { ...m, feedback: value } : m,
      );
      get()._syncPath(next, get().branchChoices);
    };

    const previous = current.feedback ?? null;
    apply(feedback);
    try {
      await api.post(`/conversations/${activeId}/messages/${messageId}/feedback`, { feedback });
    } catch (err) {
      // Only undo if the user has not rated again or left the chat meanwhile.
      const now = get().allMessages.find((m) => m.id === messageId);
      if (get().activeId === activeId && now && (now.feedback ?? null) === feedback) {
        apply(previous);
      }
      throw err;
    }
  },

  /**
   * Create a sibling branch with the edited prompt (keeps old versions) and
   * stream a fresh assistant reply — ChatGPT-style edit.
   * Edits are unlimited: any completed user message can be re-edited any number
   * of times; each save opens another sibling version (`1/2`, `1/3`, …).
   */
  async editMessage(messageId, content, { attachments } = {}) {
    const text = content.trim();
    if (!text) return;

    // Stop any in-flight reply first so a second (or third…) edit is never
    // blocked by `sendMessage`'s idle-only gate.
    if (get().generation.phase !== PHASE.IDLE) {
      await get()._stopActiveGeneration();
    }

    const activeId = get().activeId;
    if (!activeId) return;

    try {
      const { parentMessageId } = await api.post(
        `/conversations/${activeId}/messages/${messageId}/edit`,
        { content: text },
      );

      await get().sendMessage(text, {
        parentMessageId: parentMessageId ?? null,
        allowFromEdit: true,
        attachments,
      });
    } catch (err) {
      get()._endGeneration(err.message || 'Could not save the edit. Please try again.');
    }
  },

  /**
   * `attachments` is display metadata only (`{ name, kind, thumbnail? }`): the
   * model reads the attachment text that is already inside `text`.
   *
   * `regenerateOf` is the id of an existing user message to answer again: no
   * new user message is added, only another reply beside the earlier ones.
   */
  async sendMessage(
    text,
    { parentMessageId, allowFromEdit = false, attachments = [], regenerateOf = null } = {},
  ) {
    if (get().generation.phase !== PHASE.IDLE) {
      if (allowFromEdit) {
        await get()._stopActiveGeneration();
      } else {
        return;
      }
    }

    const activeId = await get()._ensureConversation();

    // The server saves the mode with the conversation on this send; mirror it
    // so reopening the chat shows the same mode without a reload.
    const profile = get().selectedProfile;
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === activeId && c.profile !== profile ? { ...c, profile } : c,
      ),
    }));

    const clientMessageId = crypto.randomUUID();
    // A regenerate answers a prompt that already has its real id.
    let userId = regenerateOf || `tmp-user-${clientMessageId}`;
    let assistantId = `tmp-assistant-${clientMessageId}`;

    // Resolve parent for optimistic UI when continuing (not editing).
    let resolvedParent = parentMessageId;
    if (regenerateOf) {
      const prompt = get().allMessages.find((m) => m.id === regenerateOf);
      resolvedParent = prompt?.parentMessage ?? null;
    } else if (resolvedParent === undefined) {
      const path = get().messages;
      const last = path[path.length - 1];
      resolvedParent = last ? last.id : null;
    }

    const userMsg = {
      id: userId,
      role: 'user',
      content: text,
      attachments,
      status: 'complete',
      parentMessage: resolvedParent,
      createdAt: new Date().toISOString(),
    };
    const assistantMsg = {
      id: assistantId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      provider: null,
      model: null,
      citations: [],
      parentMessage: userId,
      createdAt: new Date().toISOString(),
    };

    // Regenerating adds only the new reply and shows it in place of the old
    // one; a normal send adds the prompt too and selects it at its fork.
    const allMessages = regenerateOf
      ? [...get().allMessages, assistantMsg]
      : [...get().allMessages, userMsg, assistantMsg];
    const branchChoices = regenerateOf
      ? { ...get().branchChoices, [String(userId)]: assistantId }
      : { ...get().branchChoices, [parentKey(resolvedParent)]: userId };
    get()._syncPath(allMessages, branchChoices);
    get()._setGeneration({ phase: PHASE.QUEUED, notice: null, position: 0 });

    const patchById = (id, patch) => {
      const next = get().allMessages.map((m) => (m.id === id ? { ...m, ...patch } : m));
      get()._syncPath(next, get().branchChoices);
    };

    const renameId = (prevId, nextId, extra = {}) => {
      // A temporary id can appear as a chosen version (value) and, for a user
      // message, as the fork its replies hang off (key).
      const choices = {};
      for (const [k, v] of Object.entries(get().branchChoices)) {
        choices[k === prevId ? nextId : k] = v === prevId ? nextId : v;
      }
      const next = get().allMessages.map((m) => {
        if (m.id === prevId) return { ...m, id: nextId, ...extra };
        if (m.parentMessage === prevId) return { ...m, parentMessage: nextId };
        return m;
      });
      get()._syncPath(next, choices);
    };

    // Ignore late SSE events after the user has switched away from this chat.
    const stillHere = () => get().activeId === activeId;

    /**
     * A regenerate the server never accepted (rate limit, outage, stopped
     * before it started) saved nothing. Remove the placeholder reply so the
     * earlier answer is shown again instead of an empty extra version.
     */
    const dropUnsavedRegenerate = () => {
      if (!regenerateOf || !String(assistantId).startsWith('tmp-')) return false;
      const rest = get().allMessages.filter((m) => m.id !== assistantId);
      const choices = { ...get().branchChoices };
      delete choices[String(userId)];
      get()._syncPath(rest, choices);
      return true;
    };

    const handlers = {
      onMeta: (meta) => {
        if (!stillHere()) return;
        const prevUserId = userId;
        const prevAssistantId = assistantId;
        if (meta.userMessageId) userId = meta.userMessageId;
        if (meta.assistantMessageId) assistantId = meta.assistantMessageId;

        if (prevUserId !== userId) {
          renameId(prevUserId, userId, {
            parentMessage: meta.parentMessageId ?? resolvedParent,
          });
        }
        if (prevAssistantId !== assistantId) {
          renameId(prevAssistantId, assistantId, {
            provider: meta.provider,
            model: meta.model,
            parentMessage: userId,
          });
        } else if (meta.provider) {
          patchById(assistantId, { provider: meta.provider, model: meta.model });
        }

        // Survives a refresh: the page can re-attach to this job on reload.
        if (meta.jobId) {
          get()._setGeneration({ jobId: meta.jobId });
          sessionStorage.setItem(
            `atozas:job:${activeId}`,
            JSON.stringify({ jobId: meta.jobId, assistantId }),
          );
        }
      },

      onQueued: (data) => {
        if (!stillHere()) return;
        get()._setGeneration({
          phase: PHASE.QUEUED,
          position: data.position ?? 0,
          queueDepth: data.queueDepth ?? 0,
          activeGenerations: data.activeGenerations ?? 0,
        });
      },

      // The model is loaded and prefilling; tokens have not started yet.
      onStarted: () => {
        if (!stillHere()) return;
        get()._setGeneration({ phase: PHASE.PREPARING, position: 0 });
      },

      onToken: (t) => {
        if (!stillHere()) return;
        if (get().generation.phase !== PHASE.GENERATING) {
          get()._setGeneration({ phase: PHASE.GENERATING });
        }
        const next = get().allMessages.map((m) =>
          m.id === assistantId ? { ...m, content: m.content + t } : m,
        );
        get()._syncPath(next, get().branchChoices);
      },

      onCitations: (sources) => {
        if (!stillHere()) return;
        patchById(assistantId, { retrievedSources: sources });
      },

      onTitle: (title) => {
        if (!stillHere()) return;
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === activeId ? { ...c, title } : c,
          ),
        }));
      },

      onCompleted: (data) => {
        if (!stillHere()) {
          sessionStorage.removeItem(`atozas:job:${activeId}`);
          return;
        }
        patchById(assistantId, {
          status: 'complete',
          model: data.model,
          citations: data.citations || [],
          stats: data.stats || null,
        });
        sessionStorage.removeItem(`atozas:job:${activeId}`);
        get()._endGeneration(
          data.truncatedInput
            ? 'Your message was long, so the earlier part was trimmed to fit the model context.'
            : null,
        );
      },

      onCancel: () => {
        sessionStorage.removeItem(`atozas:job:${activeId}`);
        if (!stillHere()) return;
        if (dropUnsavedRegenerate()) {
          get()._endGeneration();
          return;
        }
        patchById(assistantId, { status: 'stopped' });
        get()._endGeneration();
      },

      onError: (err) => {
        sessionStorage.removeItem(`atozas:job:${activeId}`);
        if (!stillHere()) return;
        if (dropUnsavedRegenerate()) {
          get()._endGeneration(err.message || 'Could not regenerate the answer. Please try again.');
          return;
        }
        const current = get().allMessages.find((m) => m.id === assistantId);
        patchById(assistantId, {
          status: 'error',
          content: current?.content || '',
          error: err.message,
        });
        get()._endGeneration(
          err.code === 'QUEUE_FULL' || err.code === 'INFERENCE_UNAVAILABLE'
            ? 'ATOZAS AI is temporarily unavailable. Please try again in a moment.'
            : null,
        );
      },

      // Connection dropped without a terminal event; the worker keeps going.
      onClose: () => {
        if (!stillHere()) return;
        if (get().generation.phase === PHASE.IDLE) return;
        patchById(assistantId, { status: 'complete' });
        get()._endGeneration('The connection dropped. Reload to see the finished reply.');
      },
    };

    const stream = streamChat(
      activeId,
      {
        // When regenerating, the server answers its own stored copy of the prompt.
        ...(regenerateOf ? { regenerateOf } : { content: text }),
        provider: get().selectedProvider,
        model: get().selectedModel || undefined,
        profile,
        clientMessageId,
        ...(attachments?.length ? { attachments } : {}),
        // Always sent explicitly so edit siblings land on the right parent.
        parentMessageId: resolvedParent,
      },
      handlers,
    );

    set({ _stream: stream });
  },

  /**
   * Re-attaches to a generation that was running when the page was reloaded.
   * Call once after `openConversation`.
   */
  async resumeActiveGeneration(conversationId) {
    const saved = sessionStorage.getItem(`atozas:job:${conversationId}`);
    if (!saved) return;

    let jobId;
    let assistantId;
    try {
      ({ jobId, assistantId } = JSON.parse(saved));
    } catch {
      sessionStorage.removeItem(`atozas:job:${conversationId}`);
      return;
    }
    if (!jobId || !assistantId) return;

    const patchById = (id, patch) => {
      const next = get().allMessages.map((m) => (m.id === id ? { ...m, ...patch } : m));
      get()._syncPath(next, get().branchChoices);
    };

    get()._setGeneration({ phase: PHASE.GENERATING, jobId });

    // The already-persisted prefix is on screen; replay only what follows it.
    const existing = get().allMessages.find((m) => m.id === assistantId);
    const stream = resumeStream(
      conversationId,
      jobId,
      { lastSeq: 0 },
      {
        onToken: (t) => {
          const next = get().allMessages.map((m) =>
            m.id === assistantId ? { ...m, content: m.content + t } : m,
          );
          get()._syncPath(next, get().branchChoices);
        },
        onCompleted: (data) => {
          patchById(assistantId, {
            status: 'complete',
            citations: data.citations || [],
            stats: data.stats || null,
          });
          sessionStorage.removeItem(`atozas:job:${conversationId}`);
          get()._endGeneration();
        },
        onCancel: () => {
          patchById(assistantId, { status: 'stopped' });
          sessionStorage.removeItem(`atozas:job:${conversationId}`);
          get()._endGeneration();
        },
        onError: () => {
          sessionStorage.removeItem(`atozas:job:${conversationId}`);
          get()._endGeneration();
        },
        onClose: () => get()._endGeneration(),
      },
    );

    // Wipe the optimistic prefix so replayed tokens rebuild it exactly once.
    if (existing) patchById(assistantId, { content: '' });

    set({ _stream: stream });
  },
}));

export default useChat;
