import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRecognitionCtor,
  joinDictation,
  recognitionErrorMessage,
  speechLanguage,
} from '../lib/speech.js';

/**
 * Dictation into a text box using the browser's speech recognition.
 *
 * One press listens for one spoken passage and stops by itself at the first
 * pause. (Continuous listening is left off on purpose: Chrome on Android
 * repeats earlier words in every result when it is on.)
 *
 * While listening, the words appear in the box as they are recognised, after
 * whatever was already typed.
 *
 * This hook never asks for consent — the caller must have it before `start()`.
 *
 * @param {{ getText: () => string, setText: (text: string) => void }} box
 */
export function useVoiceInput({ getText, setText }) {
  const Recognition = getRecognitionCtor();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const active = useRef(null);
  // Always call the newest callbacks without restarting recognition on re-render.
  const box = useRef({ getText, setText });
  box.current = { getText, setText };

  /** Stops listening and drops anything still on its way (e.g. the message was sent). */
  const cancel = useCallback(() => {
    const recognition = active.current;
    active.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        /* already stopped */
      }
    }
    setListening(false);
  }, []);

  /** Stops listening but keeps what was heard so far. */
  const stop = useCallback(() => {
    try {
      active.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(() => {
    if (!Recognition || active.current) return;
    setError(null);

    const recognition = new Recognition();
    recognition.lang = speechLanguage();
    recognition.continuous = false;
    recognition.interimResults = true;

    const base = box.current.getText();

    recognition.onresult = (event) => {
      if (active.current !== recognition) return;
      let spoken = '';
      for (let i = 0; i < event.results.length; i += 1) {
        spoken += event.results[i][0]?.transcript || '';
      }
      box.current.setText(joinDictation(base, spoken));
    };

    recognition.onerror = (event) => {
      if (active.current !== recognition) return;
      setError(recognitionErrorMessage(event.error));
    };

    recognition.onend = () => {
      if (active.current !== recognition) return;
      active.current = null;
      setListening(false);
    };

    try {
      recognition.start();
      active.current = recognition;
      setListening(true);
    } catch {
      setError(recognitionErrorMessage('unknown'));
    }
  }, [Recognition]);

  // Leaving the page must release the microphone.
  useEffect(() => cancel, [cancel]);

  return {
    supported: Boolean(Recognition),
    listening,
    error,
    clearError: useCallback(() => setError(null), []),
    start,
    stop,
    cancel,
  };
}
