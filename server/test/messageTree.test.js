import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActivePath,
  isUnlinkedLinearHistory,
  selectSharedPath,
} from '../src/services/messageTree.js';

/**
 * A conversation is a tree: an edited prompt and a regenerated answer both add
 * a sibling instead of overwriting. These tests pin down which single line
 * through that tree is treated as "the conversation" — most visibly on a shared
 * link, where showing every version in a row reads as the assistant answering
 * the same question twice.
 */

let clock = 0;
function msg(id, role, parentMessage, extra = {}) {
  clock += 1;
  return {
    id,
    role,
    parentMessage,
    status: 'complete',
    createdAt: new Date(2026, 0, 1, 0, 0, clock).toISOString(),
    ...extra,
  };
}

const ids = (messages) => messages.map((m) => m.id);

test('a regenerated answer replaces the earlier one on the active path', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('a1b', 'assistant', 'u1'), // regenerated
  ];

  assert.deepEqual(ids(buildActivePath(messages)), ['u1', 'a1b']);
});

test('a shared link shows the newest answer once, not both versions', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('a1b', 'assistant', 'u1'),
    msg('u2', 'user', 'a1b'),
    msg('a2', 'assistant', 'u2'),
  ];

  assert.deepEqual(ids(selectSharedPath(messages)), ['u1', 'a1b', 'u2', 'a2']);
});

test('a shared link shows the newest edit of a prompt, not every edit', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('u1-edited', 'user', null), // edit of the first prompt: a second root
    msg('a1-edited', 'assistant', 'u1-edited'),
  ];

  assert.deepEqual(ids(selectSharedPath(messages)), ['u1-edited', 'a1-edited']);
});

test('an answer still being regenerated falls back to the last finished one', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('a1b', 'assistant', 'u1', { status: 'streaming' }),
  ];

  assert.deepEqual(ids(selectSharedPath(messages)), ['u1', 'a1']);
});

test('a failed regenerate does not hide the answer that worked', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('a1b', 'assistant', 'u1', { status: 'error' }),
  ];

  assert.deepEqual(ids(selectSharedPath(messages)), ['u1', 'a1']);
});

test('a private message is left out without cutting off what follows it', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1', { isPrivate: true }),
    msg('u2', 'user', 'a1'),
    msg('a2', 'assistant', 'u2'),
  ];

  assert.deepEqual(ids(selectSharedPath(messages)), ['u1', 'u2', 'a2']);
});

test('a chat saved before messages were linked is shared whole, in order', () => {
  // Every message at the root: an old straight-line chat, not three edits.
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', null),
    msg('u2', 'user', null),
    msg('a2', 'assistant', null),
  ];

  assert.equal(isUnlinkedLinearHistory(messages), true);
  assert.deepEqual(ids(selectSharedPath(messages)), ['u1', 'a1', 'u2', 'a2']);
});

test('two root prompts with linked answers are edits, not old linear history', () => {
  const messages = [
    msg('u1', 'user', null),
    msg('a1', 'assistant', 'u1'),
    msg('u1-edited', 'user', null),
  ];

  assert.equal(isUnlinkedLinearHistory(messages), false);
});
