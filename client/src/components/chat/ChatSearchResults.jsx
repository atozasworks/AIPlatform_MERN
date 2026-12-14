import { relativeTime } from '../../lib/time.js';
import { highlightParts } from '../../lib/chatFolders.js';
import Spinner from '../ui/Spinner.jsx';

/** Text with the searched words marked. The text is never turned into HTML. */
function Highlighted({ text, query }) {
  return highlightParts(text, query).map((part, i) =>
    part.hit ? (
      <mark
        key={i}
        className="rounded bg-amber-200/80 px-0.5 text-inherit dark:bg-amber-500/30"
      >
        {part.text}
      </mark>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
}

/**
 * The sidebar list while a search is typed: chats from the whole history whose
 * title or messages contain the words, each with the line that matched.
 *
 * @param {object} props
 * @param {string} props.query
 * @param {boolean} props.loading
 * @param {string|null} props.error
 * @param {Array<object>|null} props.results  Null until the first answer arrives.
 * @param {Array<{ id: string, name: string }>} props.folders
 * @param {string|null} props.activeId
 * @param {(result: object) => void} props.onOpen
 * @param {() => void} props.onRetry
 */
export default function ChatSearchResults({
  query,
  loading,
  error,
  results,
  folders,
  activeId,
  onOpen,
  onRetry,
}) {
  const folderName = (id) => folders.find((f) => f.id === id)?.name || '';

  if (error) {
    return (
      <div className="px-3 py-6 text-center text-sm text-red-600 dark:text-red-400" role="alert">
        <p>{error}</p>
        <button type="button" onClick={onRetry} className="mt-1 font-medium underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }

  if (results === null) {
    return (
      <div className="flex justify-center py-8" aria-label="Searching">
        <Spinner size={20} />
      </div>
    );
  }

  return (
    <div aria-live="polite">
      <div className="mb-1 flex items-center gap-2 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        <span>
          {results.length === 0
            ? 'No results'
            : `${results.length} ${results.length === 1 ? 'chat' : 'chats'} found`}
        </span>
        {loading && <Spinner size={12} />}
      </div>

      {results.length === 0 ? (
        <p className="px-3 py-5 text-center text-sm text-slate-400">
          No chat has &ldquo;{query}&rdquo; in its title or messages.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {results.map((r) => {
            const inFolder = folderName(r.folder);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onOpen(r)}
                  className={`block w-full rounded-xl px-2.5 py-2 text-left transition ${
                    activeId === r.id
                      ? 'bg-gradient-to-r from-blue-50 to-violet-50 dark:from-blue-900/30 dark:to-violet-900/30'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium" title={r.title}>
                      <Highlighted text={r.title || 'New chat'} query={query} />
                    </span>
                    <span className="flex-none text-[11px] text-slate-400">
                      {relativeTime(r.lastMessageAt)}
                    </span>
                  </span>
                  {r.match?.snippet && (
                    <span className="mt-0.5 block break-words text-xs leading-snug text-slate-500 line-clamp-2 dark:text-slate-400">
                      {r.match.role === 'user' ? 'You: ' : ''}
                      <Highlighted text={r.match.snippet} query={query} />
                    </span>
                  )}
                  {(inFolder || r.archived) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {inFolder && (
                        <span className="max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {inFolder}
                        </span>
                      )}
                      {r.archived && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                          Archived
                        </span>
                      )}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
