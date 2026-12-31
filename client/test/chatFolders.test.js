import test from 'node:test';
import assert from 'node:assert/strict';
import {
  byPinnedThenRecent,
  folderNameProblem,
  groupConversations,
  highlightParts,
  mergeConversations,
  readOpenFolders,
} from '../src/lib/chatFolders.js';
import { buildDisplayPath, choicesForMessage } from '../src/lib/messageTree.js';

const chat = (id, extra = {}) => ({
  id,
  title: `Chat ${id}`,
  lastMessageAt: `2026-12-${String(10 + Number(id.replace(/\D/g, '') || 0)).padStart(2, '0')}T10:00:00Z`,
  ...extra,
});
const ids = (list) => list.map((c) => c.id);
const FOLDERS = [
  { id: 'f1', name: 'Work', count: 2 },
  { id: 'f2', name: 'Home', count: 0 },
];

test('chats are split into pinned, folders and recent, each chat in one place only', () => {
  const list = [
    chat('c1'),
    chat('c2', { pinned: true }),
    chat('c3', { folder: 'f1' }),
    chat('c4', { folder: 'f1', pinned: true }),
    chat('c5', { folder: 'f1' }),
  ];
  const groups = groupConversations(list, { folders: FOLDERS });
  assert.deepEqual(ids(groups.pinned), ['c2']);
  assert.deepEqual(ids(groups.recent), ['c1']);
  // In a folder: pinned first, then newest first.
  assert.deepEqual(ids(groups.byFolder.f1), ['c4', 'c5', 'c3']);
  assert.equal(groups.byFolder.f2, undefined);
  assert.equal(groups.total, 5);
});

test('a chat whose folder is unknown is shown as an ordinary chat, never lost', () => {
  const list = [chat('c1', { folder: 'gone' }), chat('c2', { folder: 'gone', pinned: true })];
  const groups = groupConversations(list, { folders: FOLDERS });
  assert.deepEqual(ids(groups.recent), ['c1']);
  assert.deepEqual(ids(groups.pinned), ['c2']);
  // The same while the folder list has not arrived yet.
  assert.deepEqual(ids(groupConversations([chat('c3', { folder: 'f1' })], {}).recent), ['c3']);
});

test('the list keeps the order it is given for chats outside folders', () => {
  const list = [chat('c9'), chat('c1'), chat('c5')];
  assert.deepEqual(ids(groupConversations(list, { folders: FOLDERS }).recent), ['c9', 'c1', 'c5']);
});

test('empty "New chat" shells are hidden unless open', () => {
  const list = [chat('c1', { title: 'New chat' }), chat('c2', { title: ' New chat ' }), chat('c3')];
  assert.deepEqual(ids(groupConversations(list, {}).recent), ['c3']);
  assert.deepEqual(ids(groupConversations(list, { activeId: 'c1' }).recent), ['c1', 'c3']);
});

test('active and archived chats never mix, and the archived view has no folders', () => {
  const list = [
    chat('c1'),
    chat('c2', { archived: true }),
    chat('c3', { archived: true, folder: 'f1', pinned: true }),
    chat('c4', { folder: 'f1' }),
  ];
  const active = groupConversations(list, { folders: FOLDERS });
  assert.deepEqual(ids(active.recent), ['c1']);
  assert.deepEqual(ids(active.byFolder.f1), ['c4']);
  assert.deepEqual(active.pinned, []);

  const archived = groupConversations(list, { folders: FOLDERS, showArchived: true });
  assert.deepEqual(ids(archived.recent), ['c2', 'c3']);
  assert.deepEqual(archived.pinned, []);
  assert.deepEqual(archived.byFolder, {});
  assert.equal(archived.total, 2);
});

test('a typed word narrows every list by title, whatever the case', () => {
  const list = [
    chat('c1', { title: 'Leave policy' }),
    chat('c2', { title: 'Trip plan', folder: 'f1' }),
    chat('c3', { title: 'Sick LEAVE form', folder: 'f1' }),
  ];
  const groups = groupConversations(list, { folders: FOLDERS, query: ' leave ' });
  assert.deepEqual(ids(groups.recent), ['c1']);
  assert.deepEqual(ids(groups.byFolder.f1), ['c3']);
  assert.equal(groupConversations(list, { folders: FOLDERS, query: 'zzz' }).total, 0);
  assert.deepEqual(groupConversations(null, {}), { pinned: [], recent: [], byFolder: {}, total: 0 });
});

test('mergeConversations adds and updates chats without repeating any', () => {
  const merged = mergeConversations(
    [chat('c1'), chat('c3', { title: 'Old title', profile: 'fast' })],
    [chat('c3', { title: 'New title' }), chat('c2', { pinned: true })],
  );
  assert.deepEqual(ids(merged), ['c2', 'c3', 'c1']);
  // Fields the newer copy does not carry are kept.
  assert.deepEqual(
    { title: merged[1].title, profile: merged[1].profile },
    { title: 'New title', profile: 'fast' },
  );
  assert.deepEqual(mergeConversations(null, undefined), []);
  assert.deepEqual(ids(mergeConversations([chat('c1')], [{ title: 'no id' }])), ['c1']);
  assert.ok(byPinnedThenRecent(chat('c1', { pinned: true }), chat('c9')) < 0);
});

test('folderNameProblem explains what is wrong with a name', () => {
  assert.equal(folderNameProblem('Recipes', FOLDERS), '');
  assert.match(folderNameProblem('   ', FOLDERS), /Enter a name/);
  assert.match(folderNameProblem('x'.repeat(61), FOLDERS), /60 characters/);
  assert.equal(folderNameProblem('x'.repeat(60), FOLDERS), '');
  assert.match(folderNameProblem('<b>Work</b>', FOLDERS), /not allowed/);
  assert.match(folderNameProblem('Work\u0007', FOLDERS), /not allowed/);
  assert.match(folderNameProblem(' work ', FOLDERS), /already have/);
  // Renaming a folder may keep its own name or change only its letter case.
  assert.equal(folderNameProblem('WORK', FOLDERS, 'f1'), '');
  assert.match(folderNameProblem('home', FOLDERS, 'f1'), /already have/);
  assert.match(folderNameProblem(undefined), /Enter a name/);
});

test('highlightParts marks every match and loses no text', () => {
  const parts = highlightParts('Paid leave and unpaid LEAVE', 'leave');
  assert.deepEqual(parts, [
    { text: 'Paid ', hit: false },
    { text: 'leave', hit: true },
    { text: ' and unpaid ', hit: false },
    { text: 'LEAVE', hit: true },
  ]);
  assert.equal(parts.map((p) => p.text).join(''), 'Paid leave and unpaid LEAVE');
  assert.deepEqual(highlightParts('nothing here', 'leave'), [{ text: 'nothing here', hit: false }]);
  assert.deepEqual(highlightParts('plain', ''), [{ text: 'plain', hit: false }]);
  assert.deepEqual(highlightParts('', 'x'), []);
  assert.deepEqual(highlightParts('leave', 'leave'), [{ text: 'leave', hit: true }]);
});

test('highlightParts treats the words as plain text, in any script', () => {
  assert.deepEqual(highlightParts('cost (a+b) total', '(a+b)')[1], { text: '(a+b)', hit: true });
  assert.deepEqual(highlightParts('<img src=x>', 'img')[1], { text: 'img', hit: true });
  assert.deepEqual(highlightParts('ಇದು ಒಂದು ಸಾಲು', 'ಒಂದು')[1], { text: 'ಒಂದು', hit: true });
  // Where lower-casing changes the length, the text is shown whole and unmarked.
  const odd = 'İstanbul trip';
  assert.equal(highlightParts(odd, 'trip').map((p) => p.text).join(''), odd);
});

test('readOpenFolders survives anything stored', () => {
  assert.deepEqual(readOpenFolders('["a","b"]'), ['a', 'b']);
  assert.deepEqual(readOpenFolders('["a",1,null,{"x":1}]'), ['a']);
  assert.deepEqual(readOpenFolders('{"a":1}'), []);
  assert.deepEqual(readOpenFolders('not json'), []);
  assert.deepEqual(readOpenFolders(null), []);
});

// A chat with an edited prompt (u1 → u1b) and a regenerated answer (a2 → a2b).
const TREE = [
  { id: 'u1', role: 'user', parentMessage: null, createdAt: '2026-12-01T10:00:00Z', content: 'first wording' },
  { id: 'a1', role: 'assistant', parentMessage: 'u1', createdAt: '2026-12-01T10:00:05Z', content: 'answer to first' },
  { id: 'u2', role: 'user', parentMessage: 'a1', createdAt: '2026-12-01T10:01:00Z', content: 'follow up' },
  { id: 'a2', role: 'assistant', parentMessage: 'u2', createdAt: '2026-12-01T10:01:05Z', content: 'older reply' },
  { id: 'a2b', role: 'assistant', parentMessage: 'u2', createdAt: '2026-12-01T10:02:00Z', content: 'newer reply' },
  { id: 'u1b', role: 'user', parentMessage: null, createdAt: '2026-12-01T10:05:00Z', content: 'second wording' },
  { id: 'a1b', role: 'assistant', parentMessage: 'u1b', createdAt: '2026-12-01T10:05:05Z', content: 'answer to second' },
];
const shown = (choices) => buildDisplayPath(TREE, choices).map((m) => m.id);

test('choicesForMessage puts an older version of a chat on screen', () => {
  // By default the newest wording is shown, which hides the first one.
  assert.deepEqual(shown({}), ['u1b', 'a1b']);

  for (const target of ['u1', 'a1', 'u2', 'a2', 'a2b', 'u1b', 'a1b']) {
    assert.ok(shown(choicesForMessage(TREE, target)).includes(target), `${target} is not shown`);
  }
  assert.deepEqual(shown(choicesForMessage(TREE, 'a2')), ['u1', 'a1', 'u2', 'a2']);
  // Below the message, the newest versions are used as usual.
  assert.deepEqual(shown(choicesForMessage(TREE, 'a1')), ['u1', 'a1', 'u2', 'a2b']);
});

test('choicesForMessage is harmless for an unknown message or broken data', () => {
  assert.deepEqual(choicesForMessage(TREE, 'nope'), {});
  assert.deepEqual(choicesForMessage(null, 'u1'), {});
  const loop = [
    { id: 'x', role: 'user', parentMessage: 'y' },
    { id: 'y', role: 'assistant', parentMessage: 'x' },
  ];
  assert.equal(typeof choicesForMessage(loop, 'x'), 'object');
});
