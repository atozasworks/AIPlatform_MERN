/**
 * Helpers for voice input (speech → text) and read aloud (text → speech).
 *
 * Both use what the browser already has; nothing here talks to the ATOZAS
 * server. That has one privacy consequence worth spelling out:
 *
 *  - Voice input uses the browser's own speech recognition. Chrome and Edge
 *    send the recorded audio to their vendor's speech service to turn it into
 *    text. The user is told this and must agree once before the microphone is
 *    ever started (see `hasVoiceConsent`).
 *
 *  - Read aloud only uses voices installed on the device (`localService`), so
 *    the answer text is never sent anywhere to be spoken. If the device has no
 *    such voice, read aloud is simply not offered.
 *
 * Everything in this file is a plain function with no React in it, so it can be
 * tested with `node --test`.
 */

const CONSENT_KEY = 'atozas:voice-input-consent';

/** The browser's speech-recognition constructor, or null when it has none (e.g. Firefox). */
export function getRecognitionCtor(win = globalThis.window) {
  return win?.SpeechRecognition || win?.webkitSpeechRecognition || null;
}

/**
 * Language to listen and speak in. The assistant answers in English only, so a
 * non-English browser still gets English — Indian English, the site's main
 * audience — rather than a voice that would mispronounce every word.
 */
export function speechLanguage(nav = globalThis.navigator) {
  const preferred = nav?.language || '';
  return /^en\b/i.test(preferred) ? preferred : 'en-IN';
}

export function hasVoiceConsent(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(CONSENT_KEY) === 'yes';
  } catch {
    // Storage blocked (private mode): ask every time rather than assume a yes.
    return false;
  }
}

export function grantVoiceConsent(storage = globalThis.localStorage) {
  try {
    storage?.setItem(CONSENT_KEY, 'yes');
  } catch {
    /* not remembered; the notice is shown again next time */
  }
}

/** Forgets the microphone notice was accepted, so it is shown again next time. */
export function revokeVoiceConsent(storage = globalThis.localStorage) {
  try {
    storage?.removeItem(CONSENT_KEY);
  } catch {
    /* nothing was remembered, so there is nothing to forget */
  }
}

const SPEED_KEY = 'atozas:read-aloud-speed';

/** Read-aloud speeds on offer. `rate` is what the browser's speech engine takes. */
export const READ_ALOUD_SPEEDS = [
  { id: 'slow', label: 'Slow', rate: 0.85 },
  { id: 'normal', label: 'Normal', rate: 1 },
  { id: 'fast', label: 'Fast', rate: 1.25 },
];

/** The speed chosen on this device; 'normal' when none (or an unknown one) is saved. */
export function getReadAloudSpeed(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(SPEED_KEY);
    return READ_ALOUD_SPEEDS.some((s) => s.id === saved) ? saved : 'normal';
  } catch {
    return 'normal';
  }
}

export function setReadAloudSpeed(id, storage = globalThis.localStorage) {
  if (!READ_ALOUD_SPEEDS.some((s) => s.id === id)) return;
  try {
    storage?.setItem(SPEED_KEY, id);
  } catch {
    /* not remembered; reading stays at normal speed */
  }
}

/** The speech-engine rate for the chosen speed. */
export function readAloudRate(storage = globalThis.localStorage) {
  const id = getReadAloudSpeed(storage);
  return READ_ALOUD_SPEEDS.find((s) => s.id === id)?.rate ?? 1;
}

/**
 * Adds dictated words to what is already typed, with one space between them
 * and no stray space at the start.
 */
export function joinDictation(base, spoken) {
  const words = String(spoken || '').trim();
  const before = String(base || '');
  if (!words) return before;
  if (!before) return words;
  return /\s$/.test(before) ? before + words : `${before} ${words}`;
}

/** What to tell the user for a speech-recognition error code; null when there is nothing to say. */
export function recognitionErrorMessage(code) {
  switch (code) {
    case 'aborted':
      // The user (or the app) stopped it on purpose.
      return null;
    case 'no-speech':
      return 'No speech was heard. Tap the microphone and try again.';
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow the microphone for this site in your browser settings, then try again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return "Voice input could not reach your browser's speech service. Check your internet connection, or type your message instead.";
    case 'language-not-supported':
      return 'Voice input does not support English on this browser.';
    default:
      return 'Voice input stopped unexpectedly. Please try again.';
  }
}

/**
 * Turns an answer written in Markdown into plain sentences for a voice.
 *
 * A voice reads every character it is given, so "**Note:**" comes out as
 * "asterisk asterisk note", a table as a string of "vertical bar", and a link
 * as a spelled-out URL. Code is skipped altogether: read aloud it is noise.
 */
export function toSpeechText(markdown) {
  let text = String(markdown || '');

  // Code blocks first, so nothing below touches what is inside them.
  text = text.replace(/```[\s\S]*?(```|$)/g, '\nCode example skipped.\n');
  text = text.replace(/`([^`\n]+)`/g, '$1');

  // Images and links keep their words and lose the address.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/https?:\/\/\S+/g, 'link');

  // Citation markers such as [1] or [2][3].
  text = text.replace(/\[\d+\]/g, '');

  text = text.replace(/<[^>\n]+>/g, '');

  const lines = text.split(/\r?\n/).map((raw) => {
    let line = raw;
    // Table separator rows and horizontal rules carry no words.
    if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return '';
    line = line.replace(/^\s*>+\s?/, ''); // blockquote
    line = line.replace(/^\s*#{1,6}\s+/, ''); // heading
    line = line.replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, ''); // bullet / task item
    // Table row: cells become a comma-separated sentence.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(', ');
    }
    return line;
  });

  text = lines
    .map((line) => line.trim())
    .filter(Boolean)
    // A line break is a pause; give the voice a full stop where there is none.
    // Closing emphasis marks are looked past: '**Key points:**' already ends a clause.
    .map((line) => (/[.!?:;,।][*_~]*$/.test(line) ? line : `${line}.`))
    .join(' ');

  // Emphasis markers. Underscores inside a word (snake_case) are left alone.
  text = text.replace(/(\*\*|__)(\S(?:[\s\S]*?\S)?)\1/g, '$2');
  text = text.replace(/~~(\S(?:[\s\S]*?\S)?)~~/g, '$1');
  text = text.replace(/\*(\S(?:[^*]*?\S)?)\*/g, '$1');
  text = text.replace(/(^|[^A-Za-z0-9])_(\S(?:[^_]*?\S)?)_(?![A-Za-z0-9])/g, '$1$2');

  return text
    .replace(/\s+/g, ' ')
    // A removed marker (e.g. a citation) can leave a space before punctuation.
    .replace(/ ([.,!?;:])/g, '$1')
    .trim();
}

/**
 * Splits text into short pieces, each spoken as its own utterance.
 *
 * Browsers cut off a single long utterance part-way through (Chrome after about
 * fifteen seconds), so a long answer has to be queued sentence by sentence.
 */
export function splitForSpeech(text, maxLength = 220) {
  // Break after sentence punctuation that is followed by a space ("3.5 GB"
  // stays whole). Written without a lookbehind, which older Safari cannot parse.
  const sentences = String(text || '')
    .replace(/([.!?।])\s+/g, '$1\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';

  const push = (piece) => {
    if (!piece) return;
    if (!current) current = piece;
    else if (current.length + 1 + piece.length <= maxLength) current += ` ${piece}`;
    else {
      chunks.push(current);
      current = piece;
    }
  };

  for (const sentence of sentences) {
    if (sentence.length <= maxLength) {
      push(sentence);
      continue;
    }
    // One very long sentence: break it at spaces.
    let line = '';
    for (const word of sentence.split(/\s+/)) {
      if (line && line.length + 1 + word.length > maxLength) {
        push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    push(line);
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Picks an on-device voice for `lang`, or null when the device has none.
 *
 * Voices that are not `localService` are spoken by a remote server, which
 * would mean sending the answer text off the device; they are never chosen.
 */
export function pickLocalVoice(voices, lang = 'en-IN') {
  const norm = (value) => String(value || '').replace('_', '-').toLowerCase();
  const wanted = norm(lang);
  const base = wanted.split('-')[0];

  const local = (voices || []).filter((v) => v.localService && norm(v.lang).split('-')[0] === base);
  if (!local.length) return null;

  return (
    local.find((v) => norm(v.lang) === wanted) ||
    local.find((v) => v.default) ||
    local[0]
  );
}
