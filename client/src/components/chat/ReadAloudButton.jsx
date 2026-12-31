import { useEffect } from 'react';
import { useReadAloud } from '../../store/readAloud.js';

/**
 * "Read aloud" for one answer: press to hear it, press again to stop.
 *
 * Speaks with a voice installed on the device, so the answer text is not sent
 * anywhere. Renders nothing where the device has no such voice.
 */
export default function ReadAloudButton({ messageId, text, className = '' }) {
  const init = useReadAloud((s) => s.init);
  const available = useReadAloud((s) => Boolean(s.voice));
  const speaking = useReadAloud((s) => s.speakingId === messageId);
  const toggle = useReadAloud((s) => s.toggle);

  useEffect(() => {
    init();
  }, [init]);

  // Stop if this answer leaves the screen (another chat, another version).
  useEffect(
    () => () => {
      const { speakingId, stop } = useReadAloud.getState();
      if (speakingId === messageId) stop();
    },
    [messageId],
  );

  if (!available || !text) return null;

  const label = speaking ? 'Stop reading' : 'Read aloud';

  return (
    <button
      type="button"
      onClick={() => toggle(messageId, text)}
      title={label}
      aria-label={label}
      aria-pressed={speaking}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${
        speaking ? 'text-brand-600 dark:text-brand-400' : ''
      } ${className}`}
    >
      {speaking ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
      ) : (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
      )}
    </button>
  );
}
