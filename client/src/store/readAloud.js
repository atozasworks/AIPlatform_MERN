import { create } from 'zustand';
import {
  pickLocalVoice,
  readAloudRate,
  speechLanguage,
  splitForSpeech,
  toSpeechText,
} from '../lib/speech.js';

/**
 * Read aloud: speaks an answer with a voice installed on the device.
 *
 * Kept in one store because the browser has a single speech queue — only one
 * message can be read at a time, and every "Read aloud" button needs to know
 * whether it is the one speaking.
 *
 * `voice` stays null (and the buttons stay hidden) on a device with no local
 * English voice; a remote voice is never used, see lib/speech.js.
 */

const synth = () => (typeof window !== 'undefined' ? window.speechSynthesis : null);

// Bumped on every start/stop so callbacks from an utterance that was cut off
// cannot change the state of whatever is being read now.
let session = 0;
let initialised = false;
// Chrome can garbage-collect a queued utterance before it finishes, and then
// its "end" event never arrives. Holding the queue here keeps them alive.
let queue = [];

export const useReadAloud = create((set, get) => ({
  /** The on-device voice in use, or null when read aloud is unavailable. */
  voice: null,
  /** Id of the message being read, or null. */
  speakingId: null,

  /** Finds the device voice. Safe to call many times; voices load late in Chrome. */
  init() {
    const engine = synth();
    if (!engine || initialised) return;
    initialised = true;

    const refresh = () => set({ voice: pickLocalVoice(engine.getVoices(), speechLanguage()) });
    refresh();
    engine.addEventListener?.('voiceschanged', refresh);

    // The browser keeps talking across a reload unless told to stop.
    window.addEventListener('pagehide', () => engine.cancel());
  },

  /** Starts reading `markdown` for message `id`; if that message is already being read, stops. */
  toggle(id, markdown) {
    if (get().speakingId === id) {
      get().stop();
      return;
    }

    const engine = synth();
    const { voice } = get();
    if (!engine || !voice) return;

    const chunks = splitForSpeech(toSpeechText(markdown));
    if (!chunks.length) return;

    engine.cancel();
    session += 1;
    const mine = session;
    const finish = () => {
      if (mine === session) set({ speakingId: null });
    };

    // The speed chosen in Settings (normal unless the user changed it).
    const rate = readAloudRate();
    queue = chunks.map((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = rate;
      if (index === chunks.length - 1) utterance.onend = finish;
      utterance.onerror = finish;
      return utterance;
    });
    queue.forEach((utterance) => engine.speak(utterance));

    set({ speakingId: id });
  },

  stop() {
    session += 1;
    queue = [];
    synth()?.cancel();
    set({ speakingId: null });
  },
}));
