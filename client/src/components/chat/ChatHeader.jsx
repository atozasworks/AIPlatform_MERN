import ThemeToggle from '../ui/ThemeToggle.jsx';
import { useAuth } from '../../store/auth.js';
import { useChat } from '../../store/chat.js';
import { InstallAppButton } from '../../context/PwaInstallContext.jsx';

/**
 * Chat header.
 *
 * The underlying model id/label is intentionally not shown to end users —
 * only the product name. The live-web badge remains, because it changes how
 * much to trust a time-sensitive answer.
 */
export default function ChatHeader({ onToggleSidebar }) {
  const user = useAuth((s) => s.user);
  const webRetrieval = useChat((s) => s.webRetrieval);
  const temporary = useChat((s) => s.temporary);
  const setTemporary = useChat((s) => s.setTemporary);
  const initial = user?.name?.[0]?.toUpperCase() || 'U';

  return (
    <header className="flex items-center gap-2 px-4 py-3 sm:gap-3">
      <button
        onClick={onToggleSidebar}
        className="flex-none rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 dark:hover:bg-slate-800"
        aria-label="Toggle sidebar"
        title="Toggle sidebar"
      >
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="3" y1="18" x2="21" y2="18" />
        </svg>
      </button>

      <div className="flex min-w-0 items-center gap-2">
        <span
          // On a phone there is room for the name or the badge, not both.
          className={`truncate text-sm font-medium text-slate-700 dark:text-slate-200 ${
            webRetrieval?.available ? 'hidden sm:inline' : ''
          }`}
        >
          ATOZAS AI
        </span>
        {webRetrieval?.available && (
          <span
            title="Time-sensitive questions are answered from freshly retrieved web sources, with citations and retrieval dates."
            className="min-w-0 truncate rounded-full bg-emerald-50 sm:flex-none px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-900"
          >
            Web Search<span className="hidden sm:inline"> Enabled</span>
          </span>
        )}
      </div>

      <div className="ml-auto flex flex-none items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setTemporary(!temporary)}
          aria-pressed={temporary}
          aria-label="Temporary chat"
          title={
            temporary
              ? 'Temporary chat is on: this chat is not saved. Click to end it.'
              : 'Temporary chat: a chat that is not saved to your history'
          }
          // A phone's header has no room for it: there the same switch sits
          // beside "New chat" in the sidebar.
          className={`hidden h-9 flex-none items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition sm:flex ${
            temporary
              ? 'border-slate-800 bg-slate-800 text-white hover:bg-slate-700 dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white'
              : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <TemporaryIcon className="h-4 w-4 flex-none" />
          <span className="hidden lg:inline">Temporary</span>
        </button>
        <InstallAppButton compact />
        <ThemeToggle />
        <div
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-sm font-semibold text-white"
          title={user?.name}
        >
          {initial}
        </div>
      </div>
    </header>
  );
}

/** A speech bubble drawn with a broken line: a chat that does not last. */
export function TemporaryIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray="3.2 3.2"
      aria-hidden
      {...props}
    >
      <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-5A8.5 8.5 0 1 1 21 11.5z" />
    </svg>
  );
}
