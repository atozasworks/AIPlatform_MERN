import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useChat } from '../../store/chat.js';
import { useAuth } from '../../store/auth.js';
import { relativeTime } from '../../lib/time.js';
import { PLANS_URL, planLabel } from '../../lib/plan.js';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import ShareLinkModal from '../ui/ShareLinkModal.jsx';
import ExportChatModal from './ExportChatModal.jsx';
import ChatSearchResults from './ChatSearchResults.jsx';
import { FolderIcon, FolderNameModal, MoveToFolderModal } from './FolderModals.jsx';
import { TemporaryIcon } from './ChatHeader.jsx';
import { MIN_SEARCH_LENGTH, groupConversations, readOpenFolders } from '../../lib/chatFolders.js';

/** Which folders are open is remembered on this device. */
const OPEN_FOLDERS_KEY = 'atozas-open-folders';
/** Wait this long after the last keystroke before searching. */
const SEARCH_DELAY_MS = 300;

export default function Sidebar({ open, onClose, onCollapse, plan }) {
  const conversations = useChat((s) => s.conversations);
  const activeId = useChat((s) => s.activeId);
  const showArchived = useChat((s) => s.showArchived);
  const setShowArchived = useChat((s) => s.setShowArchived);
  const loadConversations = useChat((s) => s.loadConversations);
  const openConversation = useChat((s) => s.openConversation);
  const newConversation = useChat((s) => s.newConversation);
  const updateConversation = useChat((s) => s.updateConversation);
  const shareConversation = useChat((s) => s.shareConversation);
  const deleteConversation = useChat((s) => s.deleteConversation);
  const folders = useChat((s) => s.folders);
  const folderState = useChat((s) => s.folderState);
  const loadFolders = useChat((s) => s.loadFolders);
  const loadFolderChats = useChat((s) => s.loadFolderChats);
  const createFolder = useChat((s) => s.createFolder);
  const renameFolder = useChat((s) => s.renameFolder);
  const deleteFolder = useChat((s) => s.deleteFolder);
  const moveConversation = useChat((s) => s.moveConversation);
  const searchChats = useChat((s) => s.searchChats);
  const endTemporaryChat = useChat((s) => s.endTemporaryChat);
  const temporary = useChat((s) => s.temporary);
  const setTemporary = useChat((s) => s.setTemporary);
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);

  const [query, setQuery] = useState('');
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [menuId, setMenuId] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [shareNotice, setShareNotice] = useState(null);
  const [shareUrl, setShareUrl] = useState(null);
  const [exporting, setExporting] = useState(null);
  const [openFolders, setOpenFolders] = useState(() => {
    try {
      return readOpenFolders(localStorage.getItem(OPEN_FOLDERS_KEY));
    } catch {
      return [];
    }
  });
  const [folderMenuId, setFolderMenuId] = useState(null);
  /** `{ mode: 'create' }` or `{ mode: 'rename', folder }` while the name dialog is open. */
  const [folderDialog, setFolderDialog] = useState(null);
  const [folderToDelete, setFolderToDelete] = useState(null);
  const [moving, setMoving] = useState(null);
  const [search, setSearch] = useState({ loading: false, error: null, results: null });
  const [searchAttempt, setSearchAttempt] = useState(0);
  const menuRef = useRef(null);

  const searchText = query.trim();
  const searching = searchText.length >= MIN_SEARCH_LENGTH;

  useEffect(() => {
    loadConversations({ archived: showArchived });
  }, [showArchived, loadConversations]);

  useEffect(() => {
    loadFolders().catch(() => {});
  }, [loadFolders]);

  useEffect(() => {
    if (!menuId && !folderMenuId) return;
    const onDoc = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuId(null);
        setFolderMenuId(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [menuId, folderMenuId]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify(openFolders));
    } catch {
      /* private mode: the folders simply start closed next time */
    }
  }, [openFolders]);

  // An open folder shows its chats: fetch them the first time (and again after
  // the main list was reloaded).
  useEffect(() => {
    if (showArchived) return;
    for (const id of openFolders) {
      const state = folderState[id];
      if (folders.some((f) => f.id === id) && !state?.loaded && !state?.loading) {
        loadFolderChats(id).catch(() => {});
      }
    }
  }, [openFolders, folders, folderState, showArchived, loadFolderChats]);

  // Opening a chat that lives in a folder (from search, say) opens that folder.
  const activeFolder = conversations.find((c) => c.id === activeId)?.folder || null;
  useEffect(() => {
    if (!activeFolder) return;
    setOpenFolders((open) => (open.includes(activeFolder) ? open : [...open, activeFolder]));
  }, [activeId, activeFolder]);

  // Search the whole history once enough is typed, a moment after typing stops.
  useEffect(() => {
    if (!searching) {
      setSearch({ loading: false, error: null, results: null });
      return undefined;
    }
    let cancelled = false;
    setSearch((prev) => ({ ...prev, loading: true, error: null }));
    const timer = setTimeout(async () => {
      try {
        const results = await searchChats(searchText);
        if (!cancelled) setSearch({ loading: false, error: null, results });
      } catch (err) {
        if (!cancelled) {
          setSearch({ loading: false, error: err.message || 'Search failed.', results: [] });
        }
      }
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searching, searchText, searchAttempt, searchChats]);

  // Below the search length the box narrows the loaded lists by title, as before.
  const { pinned, recent, byFolder, total } = useMemo(
    () =>
      groupConversations(conversations, {
        activeId,
        showArchived,
        folders,
        query: searching ? '' : query,
      }),
    [conversations, activeId, showArchived, folders, searching, query],
  );

  const closeIfMobile = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
      onClose?.();
    }
  };

  const handleNew = async () => {
    await newConversation();
    closeIfMobile();
  };

  const handleTemporary = async () => {
    await setTemporary(!temporary);
    closeIfMobile();
  };

  const handleOpen = (id) => {
    openConversation(id);
    closeIfMobile();
  };

  const startRename = (c) => {
    setMenuId(null);
    setRenamingId(c.id);
    setRenameValue(c.title || '');
  };

  const commitRename = async (id) => {
    const title = renameValue.trim();
    setRenamingId(null);
    if (!title) return;
    try {
      await updateConversation(id, { title });
    } catch {
      /* keep existing title */
    }
  };

  const handlePin = async (c) => {
    setMenuId(null);
    try {
      await updateConversation(c.id, { pinned: !c.pinned });
    } catch {
      /* not pinned; a plan limit opens the upgrade dialog by itself */
    }
  };

  const handleArchive = async (c) => {
    setMenuId(null);
    try {
      await updateConversation(c.id, { archived: !showArchived });
    } catch {
      /* not archived; a plan lock opens the upgrade dialog by itself */
    }
  };

  const handleShare = async (c) => {
    setMenuId(null);
    try {
      const { url } = await shareConversation(c.id);
      setShareUrl(url);
    } catch (err) {
      setShareNotice(err.message || 'Could not create share link');
      setTimeout(() => setShareNotice(null), 4000);
    }
  };

  const handleExport = (c) => {
    setMenuId(null);
    setExporting({ id: c.id, title: c.title || '' });
  };

  const handleMove = (c) => {
    setMenuId(null);
    setMoving({ id: c.id, title: c.title || '', folder: c.folder || null });
  };

  const openFolder = (id) =>
    setOpenFolders((open) => (open.includes(id) ? open : [...open, id]));

  const toggleFolder = (id) =>
    setOpenFolders((open) => (open.includes(id) ? open.filter((x) => x !== id) : [...open, id]));

  const closeFolderDialog = useCallback(() => setFolderDialog(null), []);
  const closeMoving = useCallback(() => setMoving(null), []);

  const submitFolderName = async (name) => {
    if (folderDialog?.mode === 'rename') {
      await renameFolder(folderDialog.folder.id, name);
      return;
    }
    const folder = await createFolder(name);
    openFolder(folder.id);
  };

  const moveTo = async (folderId) => {
    await moveConversation(moving.id, folderId);
    if (folderId) openFolder(folderId);
  };

  const confirmDeleteFolder = async () => {
    const folder = folderToDelete;
    setFolderToDelete(null);
    if (!folder) return;
    try {
      await deleteFolder(folder.id);
      setOpenFolders((open) => open.filter((id) => id !== folder.id));
    } catch (err) {
      setShareNotice(err.message || 'Could not delete the folder');
      setTimeout(() => setShareNotice(null), 4000);
    }
  };

  const openSearchResult = (result) => {
    openConversation(result.id, { focusMessageId: result.match?.messageId || null });
    closeIfMobile();
  };

  const handleDelete = async (c) => {
    setMenuId(null);
    if (!window.confirm('Delete this conversation?')) return;
    await deleteConversation(c.id);
  };

  const confirmLogout = async () => {
    setLogoutOpen(false);
    // Erased while the session can still authorise it.
    await endTemporaryChat().catch(() => {});
    logout();
  };

  const initial = user?.name?.[0]?.toUpperCase() || 'U';

  // ATOZAS plan: only a hint here. The server decides and answers 402 when a plan lacks it.
  const archiveLocked = Boolean(plan?.locked('archive_chats'));

  const renderConversationRow = (c, { pinnedSection = false, inFolder = false } = {}) => (
    <li key={c.id} className="relative">
      <div
        className={`group flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm transition ${
          activeId === c.id
            ? pinnedSection
              ? 'bg-amber-500/15 text-slate-900 ring-1 ring-amber-500/30 dark:text-white'
              : 'bg-gradient-to-r from-blue-50 to-violet-50 text-slate-900 dark:from-blue-900/30 dark:to-violet-900/30 dark:text-white'
            : pinnedSection
              ? 'bg-amber-500/5 hover:bg-amber-500/10 dark:bg-amber-500/10 dark:hover:bg-amber-500/15'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        {(pinnedSection || (inFolder && c.pinned)) && (
          <span className="flex-none text-amber-500" title="Pinned" aria-hidden>
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 17v5M9 3h6l-1 7h3l-5 6-5-6h3L9 3z" />
            </svg>
          </span>
        )}

        {renamingId === c.id ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => commitRename(c.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(c.id);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            className="min-w-0 flex-1 rounded-md border border-violet-300 bg-white px-2 py-1 text-sm outline-none dark:border-violet-700 dark:bg-slate-900"
          />
        ) : (
          <button
            onClick={() => handleOpen(c.id)}
            className={`flex-1 truncate text-left ${pinnedSection ? 'font-medium' : ''}`}
            title={c.title}
          >
            {c.title || 'New chat'}
          </button>
        )}

        <span className="flex-none text-[11px] text-slate-400 group-hover:hidden">
          {relativeTime(c.lastMessageAt || c.updatedAt || c.createdAt)}
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFolderMenuId(null);
            setMenuId(menuId === c.id ? null : c.id);
          }}
          // Shown on hover; always shown on touch screens, which cannot hover.
          className="hidden flex-none rounded p-1 text-slate-400 hover:bg-slate-200 group-hover:block dark:hover:bg-slate-700 [@media(hover:none)]:block"
          title="Chat options"
          aria-label="Chat options"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="5" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="12" cy="19" r="1.5" />
          </svg>
        </button>
      </div>

      {menuId === c.id && (
        <div
          ref={menuRef}
          className="absolute right-2 top-10 z-40 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {!showArchived && (
            <MenuBtn onClick={() => handlePin(c)}>
              {c.pinned ? 'Unpin' : 'Pin chat'}
            </MenuBtn>
          )}
          <MenuBtn onClick={() => startRename(c)}>Rename</MenuBtn>
          {!showArchived && <MenuBtn onClick={() => handleMove(c)}>Move to folder</MenuBtn>}
          <MenuBtn onClick={() => handleArchive(c)}>
            {showArchived ? 'Unarchive' : 'Archive'}
            {!showArchived && archiveLocked && (
              <span className="ml-auto text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Upgrade
              </span>
            )}
          </MenuBtn>
          <MenuBtn onClick={() => handleShare(c)}>Share</MenuBtn>
          <MenuBtn onClick={() => handleExport(c)}>Export</MenuBtn>
          <MenuBtn danger onClick={() => handleDelete(c)}>
            Delete
          </MenuBtn>
        </div>
      )}
    </li>
  );

  const renderFolder = (f) => {
    const isOpen = openFolders.includes(f.id);
    const chats = byFolder[f.id] || [];
    const state = folderState[f.id] || {};
    return (
      <li key={f.id} className="relative">
        <div className="flex items-center gap-1 rounded-xl px-1.5 py-1.5 text-sm transition hover:bg-slate-100 dark:hover:bg-slate-800">
          <button
            type="button"
            onClick={() => toggleFolder(f.id)}
            aria-expanded={isOpen}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <svg
              className={`h-3.5 w-3.5 flex-none text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            <FolderIcon />
            <span className="min-w-0 flex-1 truncate font-medium" title={f.name}>
              {f.name}
            </span>
            <span className="flex-none text-[11px] text-slate-400" title={`${f.count} chats`}>
              {f.count}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenuId(null);
              setFolderMenuId(folderMenuId === f.id ? null : f.id);
            }}
            className="flex-none rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
            title="Folder options"
            aria-label={`Folder options for ${f.name}`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <circle cx="12" cy="5" r="1.5" />
              <circle cx="12" cy="12" r="1.5" />
              <circle cx="12" cy="19" r="1.5" />
            </svg>
          </button>
        </div>

        {folderMenuId === f.id && (
          <div
            ref={menuRef}
            className="absolute right-2 top-9 z-40 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          >
            <MenuBtn
              onClick={() => {
                setFolderMenuId(null);
                setFolderDialog({ mode: 'rename', folder: f });
              }}
            >
              Rename
            </MenuBtn>
            <MenuBtn
              danger
              onClick={() => {
                setFolderMenuId(null);
                setFolderToDelete(f);
              }}
            >
              Delete folder
            </MenuBtn>
          </div>
        )}

        {isOpen && (
          <div className="ml-3.5 border-l border-slate-200 pl-1.5 dark:border-slate-700">
            {chats.length > 0 && (
              <ul className="space-y-0.5">
                {chats.map((c) => renderConversationRow(c, { inFolder: true }))}
              </ul>
            )}
            {chats.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-slate-400">
                {state.failed ? (
                  <>
                    Could not load this folder.{' '}
                    <button
                      type="button"
                      onClick={() => loadFolderChats(f.id).catch(() => {})}
                      className="font-medium underline underline-offset-2"
                    >
                      Try again
                    </button>
                  </>
                ) : state.loaded && !state.loading ? (
                  query.trim() && !searching ? (
                    'No chat title here matches.'
                  ) : (
                    'No chats in this folder yet. Use “Move to folder” in a chat’s menu.'
                  )
                ) : (
                  'Loading…'
                )}
              </p>
            )}
            {state.hasMore && (
              <button
                type="button"
                disabled={state.loading}
                onClick={() => loadFolderChats(f.id, { more: true }).catch(() => {})}
                className="mx-2.5 my-1 text-xs font-medium text-violet-600 hover:underline disabled:opacity-60 dark:text-violet-400"
              >
                {state.loading ? 'Loading…' : 'Show more'}
              </button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-slate-200 bg-white/95 backdrop-blur transition-transform dark:border-slate-800 dark:bg-slate-900/95 ${
          open ? 'translate-x-0' : '-translate-x-full'
        } ${open ? 'md:static md:translate-x-0' : 'md:hidden'}`}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="AtozasAi"
              className="h-9 w-9 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
            />
            <span className="text-lg font-bold tracking-tight">
              Atozas
              <span className="bg-gradient-to-r from-blue-600 to-violet-600 bg-clip-text text-transparent">
                Ai
              </span>
            </span>
          </div>
          <button
            type="button"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            onClick={() => (onCollapse ? onCollapse() : onClose?.())}
            aria-label="Close sidebar"
            title="Close sidebar"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </svg>
          </button>
        </div>

        <div className="flex gap-2 px-3 pb-2">
          <button
            onClick={handleNew}
            className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/20 transition hover:from-blue-700 hover:to-violet-700"
          >
            <span className="text-lg leading-none">+</span> New chat
          </button>
          {/* On a phone the header has no room for this switch, so it is here. */}
          <button
            type="button"
            onClick={handleTemporary}
            aria-pressed={temporary}
            aria-label="Temporary chat"
            title={
              temporary
                ? 'Temporary chat is on: this chat is not saved. Tap to end it.'
                : 'Temporary chat: a chat that is not saved to your history'
            }
            className={`flex w-11 flex-none items-center justify-center rounded-xl border transition sm:hidden ${
              temporary
                ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <TemporaryIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="px-3 pb-2">
          <div className="relative">
            <svg
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
              placeholder="Search chats and messages..."
              aria-label="Search chats and messages"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-8 text-sm outline-none transition focus:border-brand-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-800"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                aria-label="Clear search"
                title="Clear search"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-2">
          <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
            {showArchived ? 'Archived chats' : 'Chats'}
          </span>
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            className="text-[11px] font-medium text-slate-500 hover:text-violet-600 dark:hover:text-violet-400"
          >
            {showArchived ? 'Active' : 'Archived'}
          </button>
        </div>

        {shareNotice && (
          <div className="mx-3 mb-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-[11px] text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            {shareNotice}
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-2 pb-2">
          {searching ? (
            <ChatSearchResults
              query={searchText}
              loading={search.loading}
              error={search.error}
              results={search.results}
              folders={folders}
              activeId={activeId}
              onOpen={openSearchResult}
              onRetry={() => setSearchAttempt((n) => n + 1)}
            />
          ) : showArchived ? (
            total === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-400">No archived chats.</p>
            ) : (
              <ConversationGroup
                label="Archived"
                items={recent}
                renderItem={(c) => renderConversationRow(c)}
              />
            )
          ) : (
            <>
              {pinned.length > 0 && (
                <ConversationGroup
                  label="Pinned"
                  items={pinned}
                  renderItem={(c) => renderConversationRow(c, { pinnedSection: true })}
                  accent
                />
              )}

              <div className={pinned.length > 0 ? 'mt-3' : undefined}>
                <div className="mb-1 flex items-center justify-between gap-2 px-2.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Folders
                  </span>
                  <button
                    type="button"
                    onClick={() => setFolderDialog({ mode: 'create' })}
                    className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-violet-600 transition hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/40"
                  >
                    + New folder
                  </button>
                </div>
                {folders.length > 0 && <ul className="space-y-0.5">{folders.map(renderFolder)}</ul>}
              </div>

              {recent.length > 0 ? (
                <ConversationGroup
                  label="Recent"
                  items={recent}
                  renderItem={(c) => renderConversationRow(c)}
                  className="mt-3"
                />
              ) : (
                total === 0 && (
                  <p className="px-3 py-6 text-center text-sm text-slate-400">
                    {query.trim() ? 'No chat title matches.' : 'No conversations yet.'}
                  </p>
                )
              )}
            </>
          )}
        </nav>

        <div className="border-t border-slate-200 px-2 pt-2 dark:border-slate-800">
          <Link
            to="/settings"
            onClick={closeIfMobile}
            className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <svg
              className="h-4 w-4 flex-none text-slate-500 dark:text-slate-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
            Settings
          </Link>
        </div>

        <div className="p-3">
          <Link
            to={PLANS_URL}
            className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs transition hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            title="See the plans for AtozAS AI"
          >
            <span className="truncate font-medium text-slate-600 dark:text-slate-300">
              {plan?.me ? `${planLabel(plan)} plan` : 'Plans'}
            </span>
            <span className="flex-none font-semibold text-violet-600 dark:text-violet-400">
              {plan?.paid ? 'Manage' : 'Upgrade'}
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-sm font-semibold text-white">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user?.name}</p>
              <p className="truncate text-xs text-slate-400">{user?.email}</p>
            </div>
            <button
              onClick={() => setLogoutOpen(true)}
              className="flex-none rounded-lg px-2 py-1 text-xs text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Log out"
            >
              Log out
            </button>
          </div>
        </div>
      </aside>

      <ConfirmModal
        open={logoutOpen}
        title="Log out?"
        message="You will need to sign in again to continue chatting."
        confirmLabel="Log out"
        cancelLabel="Cancel"
        danger
        onConfirm={confirmLogout}
        onCancel={() => setLogoutOpen(false)}
      />

      <ShareLinkModal
        open={Boolean(shareUrl)}
        url={shareUrl}
        onClose={() => setShareUrl(null)}
      />

      <ExportChatModal conversation={exporting} onClose={() => setExporting(null)} />

      <FolderNameModal
        open={Boolean(folderDialog)}
        title={folderDialog?.mode === 'rename' ? 'Rename folder' : 'New folder'}
        initialName={folderDialog?.folder?.name || ''}
        folders={folders}
        exceptId={folderDialog?.folder?.id || null}
        confirmLabel={folderDialog?.mode === 'rename' ? 'Save' : 'Create'}
        onSubmit={submitFolderName}
        onClose={closeFolderDialog}
      />

      <MoveToFolderModal
        conversation={moving}
        folders={folders}
        onMove={moveTo}
        onCreate={createFolder}
        onClose={closeMoving}
      />

      <ConfirmModal
        open={Boolean(folderToDelete)}
        title="Delete this folder?"
        message={
          folderToDelete
            ? `"${folderToDelete.name}" will be removed. The chats in it are not deleted: they go back to your chat list.`
            : ''
        }
        confirmLabel="Delete folder"
        cancelLabel="Cancel"
        danger
        onConfirm={confirmDeleteFolder}
        onCancel={() => setFolderToDelete(null)}
      />
    </>
  );
}

function ConversationGroup({ label, items, renderItem, className = '', accent = false }) {
  if (!items.length) return null;
  return (
    <div
      className={`${className} ${
        accent
          ? 'rounded-xl border border-amber-500/20 bg-amber-500/[0.04] px-1 py-1.5 dark:border-amber-500/25 dark:bg-amber-500/[0.06]'
          : ''
      }`}
    >
      <div
        className={`mb-1 flex items-center gap-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wide ${
          accent ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
        }`}
      >
        {label === 'Pinned' && (
          <span className="text-amber-500" aria-hidden>
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 17v5M9 3h6l-1 7h3l-5 6-5-6h3L9 3z" />
            </svg>
          </span>
        )}
        {label}
      </div>
      <ul className="space-y-0.5">{items.map(renderItem)}</ul>
    </div>
  );
}

function MenuBtn({ children, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full px-3 py-2 text-left text-sm transition ${
        danger
          ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40'
          : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
      }`}
    >
      {children}
    </button>
  );
}
