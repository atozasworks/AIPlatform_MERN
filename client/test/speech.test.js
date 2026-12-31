import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRecognitionCtor,
  grantVoiceConsent,
  hasVoiceConsent,
  joinDictation,
  pickLocalVoice,
  recognitionErrorMessage,
  speechLanguage,
  splitForSpeech,
  toSpeechText,
} from '../src/lib/speech.js';

/**
 * Voice input and read aloud make two promises to the user: the microphone is
 * never started before they agree, and an answer is never sent off the device
 * to be spoken. The rest of these tests are about a voice reading words, not
 * punctuation.
 *
 * Run with:  npm test
 */

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

// ── Consent ──

test('voice input is not allowed until the user agrees, and the answer is remembered', () => {
  const storage = memoryStorage();
  assert.equal(hasVoiceConsent(storage), false);
  grantVoiceConsent(storage);
  assert.equal(hasVoiceConsent(storage), true);
});

test('blocked storage means "not agreed", never an assumed yes', () => {
  const blocked = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
  };
  assert.equal(hasVoiceConsent(blocked), false);
  assert.doesNotThrow(() => grantVoiceConsent(blocked));
  assert.equal(hasVoiceConsent(blocked), false);
});

// ── Read aloud stays on the device ──

const voice = (name, lang, localService, isDefault = false) => ({
  name,
  lang,
  localService,
  default: isDefault,
});

test('a remote voice is never chosen, even when it is the only English one', () => {
  const voices = [voice('Google UK English', 'en-GB', false), voice('Local Hindi', 'hi-IN', true)];
  assert.equal(pickLocalVoice(voices, 'en-IN'), null);
});

test('the exact language is preferred, then any local voice of that language', () => {
  const voices = [
    voice('Remote Indian', 'en-IN', false),
    voice('David', 'en-US', true, true),
    voice('Heera', 'en-IN', true),
  ];
  assert.equal(pickLocalVoice(voices, 'en-IN').name, 'Heera');
  assert.equal(pickLocalVoice(voices, 'en-AU').name, 'David');
});

test('Android-style language codes (en_US) are understood', () => {
  assert.equal(pickLocalVoice([voice('Android', 'en_US', true)], 'en-US').name, 'Android');
});

test('no voices at all means read aloud is unavailable', () => {
  assert.equal(pickLocalVoice([], 'en-IN'), null);
  assert.equal(pickLocalVoice(undefined, 'en-IN'), null);
});

// ── Browser support ──

test('speech recognition is found under either name, and absent in browsers without it', () => {
  const Standard = function Standard() {};
  const Prefixed = function Prefixed() {};
  assert.equal(getRecognitionCtor({ SpeechRecognition: Standard }), Standard);
  assert.equal(getRecognitionCtor({ webkitSpeechRecognition: Prefixed }), Prefixed);
  assert.equal(getRecognitionCtor({}), null);
  assert.equal(getRecognitionCtor(undefined), null);
});

test('a non-English browser still listens and speaks in English', () => {
  assert.equal(speechLanguage({ language: 'en-GB' }), 'en-GB');
  assert.equal(speechLanguage({ language: 'kn-IN' }), 'en-IN');
  assert.equal(speechLanguage({}), 'en-IN');
});

// ── Dictation ──

test('dictated words are added after what is already typed, with one space', () => {
  assert.equal(joinDictation('', ' hello there '), 'hello there');
  assert.equal(joinDictation('Dear team,', 'hello'), 'Dear team, hello');
  assert.equal(joinDictation('Dear team, ', 'hello'), 'Dear team, hello');
  assert.equal(joinDictation('First line\n', 'second'), 'First line\nsecond');
  assert.equal(joinDictation('kept as typed', '   '), 'kept as typed');
});

test('each recognition error has a message the user can act on; a deliberate stop has none', () => {
  assert.equal(recognitionErrorMessage('aborted'), null);
  assert.match(recognitionErrorMessage('not-allowed'), /blocked/i);
  assert.match(recognitionErrorMessage('service-not-allowed'), /blocked/i);
  assert.match(recognitionErrorMessage('no-speech'), /no speech/i);
  assert.match(recognitionErrorMessage('audio-capture'), /no microphone/i);
  assert.match(recognitionErrorMessage('network'), /internet/i);
  assert.ok(recognitionErrorMessage('something-new'));
});

// ── Markdown → spoken text ──

test('formatting marks are removed and the words kept', () => {
  assert.equal(
    toSpeechText('## Summary\n\n**Note:** an *index* is ~~slow~~ `fast`.'),
    'Summary. Note: an index is slow fast.',
  );
});

test('a bold label that already ends in a colon gets no extra full stop', () => {
  assert.equal(toSpeechText('**Key points:**\n- Fast reads'), 'Key points: Fast reads.');
});

test('code blocks are skipped, not read out character by character', () => {
  const spoken = toSpeechText('Run this:\n\n```js\nconst a = b * c;\n```\n\nThen restart.');
  assert.equal(spoken, 'Run this: Code example skipped. Then restart.');
});

test('an unfinished code block (a stopped answer) is still skipped', () => {
  assert.equal(toSpeechText('Try:\n```py\nprint(1)'), 'Try: Code example skipped.');
});

test('links keep their text and lose the address; bare addresses are not spelled out', () => {
  assert.equal(
    toSpeechText('See [the docs](https://example.com/a/b?c=1) or https://example.com/x for more.'),
    'See the docs or link for more.',
  );
});

test('citation markers are not read', () => {
  assert.equal(toSpeechText('The rate rose in March [1][2].'), 'The rate rose in March.');
});

test('lists and tables become sentences', () => {
  assert.equal(toSpeechText('- First\n- Second\n1. Third'), 'First. Second. 1. Third.');
  assert.equal(
    toSpeechText('| Name | Speed |\n|------|-------|\n| B-tree | Fast |'),
    'Name, Speed. B-tree, Fast.',
  );
});

test('snake_case names and arithmetic are left intact', () => {
  assert.equal(toSpeechText('Set max_pool_size to 2 * 4 * 8.'), 'Set max_pool_size to 2 * 4 * 8.');
});

test('empty or missing text gives nothing to say', () => {
  assert.equal(toSpeechText(''), '');
  assert.equal(toSpeechText(null), '');
  assert.deepEqual(splitForSpeech(''), []);
});

// ── Chunking ──

test('a long answer is split into short pieces at sentence ends, with no word lost', () => {
  const sentence = 'An index lets the database find rows without scanning the whole table.';
  const text = Array(12).fill(sentence).join(' ');
  const chunks = splitForSpeech(text, 220);

  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 220, `chunk too long: ${chunk.length}`);
    assert.ok(chunk.endsWith('.'), 'chunk must end at a sentence end');
  }
  assert.equal(chunks.join(' '), text);
});

test('a decimal number does not end a sentence', () => {
  assert.deepEqual(splitForSpeech('It uses 3.5 GB of memory. That is a lot.', 30), [
    'It uses 3.5 GB of memory.',
    'That is a lot.',
  ]);
});

test('one sentence longer than the limit is broken at spaces', () => {
  const long = Array(60).fill('word').join(' ');
  const chunks = splitForSpeech(long, 50);

  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.ok(chunk.length <= 50);
  assert.equal(chunks.join(' '), long);
});
