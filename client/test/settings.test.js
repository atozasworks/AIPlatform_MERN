import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_NAME_LENGTH,
  THEME_OPTIONS,
  nameProblem,
  pickDefaultProfile,
  signInMethodLabel,
} from '../src/lib/settings.js';
import {
  READ_ALOUD_SPEEDS,
  getReadAloudSpeed,
  grantVoiceConsent,
  hasVoiceConsent,
  readAloudRate,
  revokeVoiceConsent,
  setReadAloudSpeed,
} from '../src/lib/speech.js';

/** A stand-in for localStorage. */
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    size: () => data.size,
  };
}

/** Storage that throws, as a browser does when site data is blocked. */
const blockedStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

const PROFILES = [{ id: 'fast' }, { id: 'balanced' }, { id: 'detailed' }];

test('pickDefaultProfile prefers the saved mode while the server still offers it', () => {
  assert.equal(pickDefaultProfile(PROFILES, 'detailed', 'balanced'), 'detailed');
  assert.equal(pickDefaultProfile(PROFILES, '', 'balanced'), 'balanced');
  assert.equal(pickDefaultProfile(PROFILES, undefined, 'balanced'), 'balanced');
});

test('pickDefaultProfile falls back when the saved mode is no longer offered', () => {
  // "Live web" disappears when web search is switched off.
  assert.equal(pickDefaultProfile(PROFILES, 'current', 'balanced'), 'balanced');
  // Neither the saved mode nor the site default is on offer: take the first one.
  assert.equal(pickDefaultProfile(PROFILES, 'current', 'rag-grounded'), 'fast');
});

test('pickDefaultProfile copes with a catalogue that has not loaded', () => {
  assert.equal(pickDefaultProfile([], 'detailed', 'balanced'), 'balanced');
  assert.equal(pickDefaultProfile(null, 'detailed', ''), 'balanced');
  assert.equal(pickDefaultProfile(undefined, undefined, undefined), 'balanced');
});

test('nameProblem accepts ordinary names in any script', () => {
  assert.equal(nameProblem('Alice Rao'), null);
  assert.equal(nameProblem('  Alice  '), null);
  assert.equal(nameProblem('ಆಲಿಸ್ ರಾವ್'), null);
  assert.equal(nameProblem("O'Brien-Smith Jr."), null);
  assert.equal(nameProblem('x'.repeat(MAX_NAME_LENGTH)), null);
});

test('nameProblem explains what is wrong with a name the server would refuse', () => {
  assert.equal(nameProblem(''), 'Enter a name.');
  assert.equal(nameProblem('    '), 'Enter a name.');
  assert.equal(nameProblem(null), 'Enter a name.');
  assert.match(nameProblem('x'.repeat(MAX_NAME_LENGTH + 1)), /120 characters or fewer/);
  assert.match(nameProblem('<b>Alice</b>'), /< and >/);
  assert.ok(nameProblem('Two\nLines'));
});

test('signInMethodLabel names how the account signs in', () => {
  assert.equal(signInMethodLabel({ provider: 'atozas' }), 'ATOZAS account');
  assert.equal(signInMethodLabel({ provider: 'google' }), 'Google');
  assert.equal(signInMethodLabel({ googleId: '123' }), 'Google');
  assert.equal(signInMethodLabel({ provider: 'email' }), 'Email');
  assert.equal(signInMethodLabel({}), '');
  assert.equal(signInMethodLabel(null), '');
});

test('the theme choices are the three the app understands', () => {
  assert.deepEqual(THEME_OPTIONS.map((o) => o.value), ['light', 'dark', 'system']);
});

test('read aloud speed is normal until the user picks another', () => {
  const storage = memoryStorage();
  assert.equal(getReadAloudSpeed(storage), 'normal');
  assert.equal(readAloudRate(storage), 1);
  assert.equal(storage.size(), 0, 'reading the speed must not write anything');
});

test('a chosen read aloud speed is remembered and changes the rate', () => {
  const storage = memoryStorage();
  setReadAloudSpeed('slow', storage);
  assert.equal(getReadAloudSpeed(storage), 'slow');
  assert.ok(readAloudRate(storage) < 1);

  setReadAloudSpeed('fast', storage);
  assert.equal(getReadAloudSpeed(storage), 'fast');
  assert.ok(readAloudRate(storage) > 1);

  setReadAloudSpeed('normal', storage);
  assert.equal(readAloudRate(storage), 1);
});

test('an unknown read aloud speed is never saved or used', () => {
  const storage = memoryStorage();
  setReadAloudSpeed('fast', storage);
  setReadAloudSpeed('warp', storage);
  assert.equal(getReadAloudSpeed(storage), 'fast', 'a bad value must not replace a good one');

  // A value left by an older version, or edited by hand.
  assert.equal(getReadAloudSpeed(memoryStorage({ 'atozas:read-aloud-speed': '9' })), 'normal');
  assert.equal(readAloudRate(memoryStorage({ 'atozas:read-aloud-speed': '9' })), 1);
});

test('every read aloud speed is a rate browsers accept', () => {
  assert.deepEqual(READ_ALOUD_SPEEDS.map((s) => s.id), ['slow', 'normal', 'fast']);
  for (const speed of READ_ALOUD_SPEEDS) {
    assert.ok(speed.rate >= 0.5 && speed.rate <= 2, `${speed.id} is outside the usable range`);
  }
});

test('blocked storage leaves read aloud at normal speed without throwing', () => {
  assert.doesNotThrow(() => setReadAloudSpeed('fast', blockedStorage));
  assert.equal(getReadAloudSpeed(blockedStorage), 'normal');
  assert.equal(readAloudRate(blockedStorage), 1);
});

test('withdrawing the microphone notice means it is asked again', () => {
  const storage = memoryStorage();
  grantVoiceConsent(storage);
  assert.equal(hasVoiceConsent(storage), true);

  revokeVoiceConsent(storage);
  assert.equal(hasVoiceConsent(storage), false);
  assert.equal(storage.size(), 0);

  // Withdrawing twice, or with storage blocked, is harmless.
  assert.doesNotThrow(() => revokeVoiceConsent(storage));
  assert.doesNotThrow(() => revokeVoiceConsent(blockedStorage));
});
