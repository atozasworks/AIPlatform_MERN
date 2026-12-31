import { useState } from 'react';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import { grantVoiceConsent, hasVoiceConsent } from '../../lib/speech.js';

/**
 * Microphone button for a composer. `voice` is the object from `useVoiceInput`.
 *
 * The first press does not start the microphone. It explains that the browser,
 * not ATOZAS, turns the speech into text — and in Chrome and Edge that means
 * the audio goes to the browser maker's servers — and starts only after the
 * user agrees. The answer is remembered on this device.
 *
 * Renders nothing in a browser without speech recognition (e.g. Firefox).
 */
export default function VoiceInputButton({ voice }) {
  const [asking, setAsking] = useState(false);

  if (!voice.supported) return null;

  const onClick = () => {
    if (voice.listening) {
      voice.stop();
      return;
    }
    if (hasVoiceConsent()) voice.start();
    else setAsking(true);
  };

  const allow = () => {
    grantVoiceConsent();
    setAsking(false);
    voice.start();
  };

  const label = voice.listening ? 'Stop listening' : 'Speak your message';

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        title={label}
        aria-label={label}
        aria-pressed={voice.listening}
        className={`relative flex h-9 w-9 flex-none items-center justify-center rounded-full transition ${
          voice.listening
            ? 'bg-red-500 text-white hover:bg-red-600'
            : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800'
        }`}
      >
        {voice.listening && (
          <span className="absolute inset-0 animate-ping rounded-full bg-red-400 opacity-40" aria-hidden />
        )}
        <svg
          className="relative h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <rect x="9" y="2" width="6" height="12" rx="3" />
          <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
          <line x1="12" y1="18" x2="12" y2="22" />
        </svg>
      </button>

      <ConfirmModal
        open={asking}
        title="Turn on voice input?"
        message="Your browser turns your speech into text, not ATOZAS. In Chrome and Edge, what you say is sent to the browser maker's speech service (Google or Microsoft) to do this. ATOZAS receives only the text, after you press send. Do not dictate anything you would not want to leave this device."
        confirmLabel="Allow voice input"
        cancelLabel="Not now"
        onConfirm={allow}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
