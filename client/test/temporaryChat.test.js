import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMPORARY_CHAT_KEY,
  TEMPORARY_CHAT_NOTE,
  forgetTemporaryChat,
  leftoverTemporaryChat,
  rememberTemporaryChat,
} from '../src/lib/temporaryChat.js';
import { groupConversations } from '../src/lib/chatFolders.js';

/** A stand-in for sessionStorage. */
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    size: () => data.size,
  };
}
const broken = {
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
const ID = '6b1fb4741d12609146c08a0d';
const OTHER = '6b1fb4741d12609146c08a0e';

test('a temporary chat is remembered for the tab and found again after a reload', () => {
  const storage = fakeStorage();
  assert.equal(leftoverTemporaryChat(storage), null);
  rememberTemporaryChat(storage, ID);
  assert.equal(storage.getItem(TEMPORARY_CHAT_KEY), ID);
  assert.equal(leftoverTemporaryChat(storage), ID);
});

test('only a real chat id is remembered or returned', () => {
  const storage = fakeStorage();
  for (const bad of ['', null, undefined, 'tmp-123', '../conversations', `${ID}/share`, 42]) {
    rememberTemporaryChat(storage, bad);
  }
  assert.equal(storage.size(), 0);
  // Something else wrote to the key: it is not used as an id.
  assert.equal(leftoverTemporaryChat(fakeStorage({ [TEMPORARY_CHAT_KEY]: '../../auth/logout' })), null);
  assert.equal(leftoverTemporaryChat(fakeStorage({ [TEMPORARY_CHAT_KEY]: '' })), null);
});

test('forgetting removes the note, but not another chat\'s note', () => {
  const storage = fakeStorage();
  rememberTemporaryChat(storage, ID);
  forgetTemporaryChat(storage, OTHER);
  assert.equal(leftoverTemporaryChat(storage), ID);
  forgetTemporaryChat(storage, ID);
  assert.equal(leftoverTemporaryChat(storage), null);

  rememberTemporaryChat(storage, ID);
  forgetTemporaryChat(storage);
  assert.equal(leftoverTemporaryChat(storage), null);
});

test('missing or blocked storage never breaks the chat', () => {
  for (const storage of [broken, null, undefined]) {
    assert.doesNotThrow(() => rememberTemporaryChat(storage, ID));
    assert.doesNotThrow(() => forgetTemporaryChat(storage, ID));
    assert.equal(leftoverTemporaryChat(storage), null);
  }
});

test('the note shown to the user says what a temporary chat means', () => {
  assert.match(TEMPORARY_CHAT_NOTE, /not saved/);
  assert.match(TEMPORARY_CHAT_NOTE, /history, folders or search/);
  assert.match(TEMPORARY_CHAT_NOTE, /erased/);
});

test('a temporary chat is never listed in the sidebar, even when it is the open one', () => {
  const list = [
    { id: 'c1', title: 'Saved chat', lastMessageAt: '2026-12-10T10:00:00Z' },
    { id: 't1', title: 'Secret plan', temporary: true, lastMessageAt: '2026-12-11T10:00:00Z' },
    { id: 't2', title: 'Pinned secret', temporary: true, pinned: true },
    { id: 't3', title: 'Filed secret', temporary: true, folder: 'f1' },
  ];
  const groups = groupConversations(list, {
    activeId: 't1',
    folders: [{ id: 'f1', name: 'Work', count: 0 }],
  });
  assert.deepEqual(groups.recent.map((c) => c.id), ['c1']);
  assert.deepEqual(groups.pinned, []);
  assert.deepEqual(groups.byFolder, {});
  assert.equal(groups.total, 1);
});
