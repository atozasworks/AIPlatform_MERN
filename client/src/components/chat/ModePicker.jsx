import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * User-facing wording for each answer mode.
 *
 * The server's own labels and descriptions are written for operators ("Lowest
 * CPU cost per request"), and its label is also part of the system prompt, so
 * the wording shown to people lives here instead. A mode the server adds later
 * still appears: it falls back to the server's label and description.
 */
const PRESENTATION = {
  fast: { label: 'Fast', description: 'Short, direct answers.', icon: BoltIcon },
  balanced: {
    label: 'Balanced',
    description: 'Clear answers at a moderate length.',
    icon: BalanceIcon,
  },
  detailed: {
    label: 'Detailed',
    description: 'Long, thorough explanations.',
    icon: LinesIcon,
  },
  'rag-grounded': {
    label: 'My documents',
    description: 'Answers only from your documents, with citations.',
    icon: FileIcon,
  },
  current: {
    label: 'Live web',
    description: 'Searches the web first. For news, prices and today’s facts.',
    icon: GlobeIcon,
  },
  coding: { label: 'Coding', description: 'Writes and debugs code.', icon: CodeIcon },
  summarization: {
    label: 'Summarize',
    description: 'Condenses the text you provide.',
    icon: ShrinkIcon,
  },
  // ATOZAS AI answers in English only, so this mode translates into English.
  translation: {
    label: 'Translate',
    description: 'Translates text into English.',
    icon: TranslateIcon,
  },
};

function present(profile) {
  const known = PRESENTATION[profile.id];
  return {
    id: profile.id,
    label: known?.label || profile.label || profile.id,
    description: known?.description || profile.description || '',
    Icon: known?.icon || BalanceIcon,
  };
}

const MENU_WIDTH = 288;
const MENU_MAX_HEIGHT = 420;
const EDGE = 8;

/**
 * Answer-mode selector for the composer.
 *
 * The menu is rendered in a portal with fixed positioning: the composer sits
 * inside a scrolling area, which would clip an ordinary absolutely positioned
 * menu when the composer is centered on an empty chat.
 *
 * @param {object} props
 * @param {Array<{ id: string, label?: string, description?: string }>} props.profiles
 * @param {string} props.value         Selected mode id.
 * @param {string} [props.defaultId]   The server default; any other choice is highlighted.
 * @param {(id: string) => void} props.onChange
 */
export default function ModePicker({ profiles, value, defaultId = 'balanced', onChange }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const modes = (profiles || []).map(present);
  const current = modes.find((m) => m.id === value) || modes[0];

  // Open toward whichever side has more room, and never wider than the screen.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(MENU_WIDTH, window.innerWidth - EDGE * 2);
      const above = rect.top - EDGE * 2;
      const below = window.innerHeight - rect.bottom - EDGE * 2;
      const up = above >= below;
      const left = Math.min(
        Math.max(EDGE, rect.right - width),
        window.innerWidth - width - EDGE,
      );
      setPosition({
        left,
        width,
        maxHeight: Math.max(120, Math.min(MENU_MAX_HEIGHT, up ? above : below)),
        ...(up ? { bottom: window.innerHeight - rect.top + EDGE } : { top: rect.bottom + EDGE }),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const inside = (target) =>
      buttonRef.current?.contains(target) || menuRef.current?.contains(target);
    const onMouseDown = (e) => {
      if (!inside(e.target)) setOpen(false);
    };
    // The menu is fixed to the screen; if the page scrolls under it, close it.
    const onScroll = (e) => {
      if (!menuRef.current?.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  // Move keyboard focus to the selected mode once the menu is on screen.
  useEffect(() => {
    if (!open || !position) return;
    const selected = menuRef.current?.querySelector('[aria-selected="true"]');
    (selected || menuRef.current?.querySelector('[role="option"]'))?.focus();
  }, [open, position]);

  // A single mode is not a choice.
  if (modes.length < 2 || !current) return null;

  const choose = (id) => {
    setOpen(false);
    buttonRef.current?.focus();
    if (id !== value) onChange?.(id);
  };

  const onMenuKeyDown = (e) => {
    const options = Array.from(menuRef.current?.querySelectorAll('[role="option"]') || []);
    if (!options.length) return;
    const index = options.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = options[(index + 1) % options.length];
    if (e.key === 'ArrowUp') next = options[(index - 1 + options.length) % options.length];
    if (e.key === 'Home') next = options[0];
    if (e.key === 'End') next = options[options.length - 1];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  const isDefault = current.id === defaultId;
  const CurrentIcon = current.Icon;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Answer mode: ${current.label}`}
        title={`Answer mode: ${current.label}`}
        className={`flex h-9 flex-none items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition ${
          isDefault
            ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
            : 'bg-violet-50 text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300 dark:hover:bg-violet-900/50'
        }`}
      >
        <CurrentIcon className="h-4 w-4 flex-none" />
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronIcon className="h-3 w-3 flex-none opacity-70" />
      </button>

      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label="Answer mode"
            onKeyDown={onMenuKeyDown}
            style={position}
            className="fixed z-50 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Answer mode
            </p>
            {modes.map((mode) => {
              const selected = mode.id === current.id;
              const Icon = mode.Icon;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(mode.id)}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-violet-400 ${
                    selected
                      ? 'bg-violet-50 dark:bg-violet-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 flex-none ${
                      selected ? 'text-violet-600 dark:text-violet-400' : 'text-slate-400'
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
                      {mode.label}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {mode.description}
                    </span>
                  </span>
                  {selected && (
                    <CheckIcon className="mt-0.5 h-4 w-4 flex-none text-violet-600 dark:text-violet-400" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

function Svg({ className, children }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

function BoltIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
    </Svg>
  );
}

function BalanceIcon({ className }) {
  return (
    <Svg className={className}>
      <line x1="4" y1="8" x2="20" y2="8" />
      <line x1="4" y1="16" x2="20" y2="16" />
      <circle cx="9" cy="8" r="2.5" fill="currentColor" stroke="none" />
      <circle cx="15" cy="16" r="2.5" fill="currentColor" stroke="none" />
    </Svg>
  );
}

function LinesIcon({ className }) {
  return (
    <Svg className={className}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="10" x2="20" y2="10" />
      <line x1="4" y1="14" x2="20" y2="14" />
      <line x1="4" y1="18" x2="14" y2="18" />
    </Svg>
  );
}

function FileIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="13" y2="17" />
    </Svg>
  );
}

function GlobeIcon({ className }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18Z" />
    </Svg>
  );
}

function CodeIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="m8 7-5 5 5 5" />
      <path d="m16 7 5 5-5 5" />
    </Svg>
  );
}

function ShrinkIcon({ className }) {
  return (
    <Svg className={className}>
      <line x1="4" y1="5" x2="20" y2="5" />
      <line x1="4" y1="19" x2="20" y2="19" />
      <path d="m9 9 3 3 3-3" />
      <path d="m9 15 3-3 3 3" />
    </Svg>
  );
}

function TranslateIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M4 5h8" />
      <path d="M8 3v2" />
      <path d="M5 11c3-1 5-3 6-6" />
      <path d="M6 8c1 2 3 3 5 3" />
      <path d="m13 20 4-9 4 9" />
      <path d="M14.5 17h5" />
    </Svg>
  );
}

function ChevronIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

function CheckIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

/** The user-facing name and description of an answer mode (also used by Settings). */
export { present as presentMode };
