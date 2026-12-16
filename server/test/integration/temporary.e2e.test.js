import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of temporary chats: they stay out of the chat list and of
 * search, cannot be pinned, archived, filed, shared or marked private, are
 * erased for good when deleted, and are cleared out when left behind, while
 * ordinary chats keep behaving exactly as before.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_temporary_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-temporary-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';

const HOUR = 60 * 60 * 1000;

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let Conversation;
let Message;
let service;
let alice;
let bob;

async function call(user, method, path, body) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(user ? { Cookie: user.cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

/** A chat made through the API, then given a question and an answer. */
async function makeChat(user, { temporary = false, title, question, answer, idleMs = 0 }) {
  const created = await call(user, 'POST', '/conversations', temporary ? { temporary: true } : {});
  assert.equal(created.status, 201, JSON.stringify(created.body.error));
  const id = created.body.data.conversation.id;
  const at = new Date(Date.now() - idleMs);
  await Conversation.updateOne({ _id: id }, { title, lastMessageAt: at });
  const ask = await Message.create({
    conversation: id,
    user: user.id,
    role: 'user',
    content: question,
    createdAt: at,
  });
  const reply = await Message.create({
    conversation: id,
    user: user.id,
    role: 'assistant',
    content: answer,
    parentMessage: ask._id,
    createdAt: new Date(at.getTime() + 1000),
  });
  return { id, askId: String(ask._id), replyId: String(reply._id), created: created.body.data.conversation };
}

const listed = async (user, query = '') => {
  const { status, body } = await call(user, 'GET', `/conversations${query}`);
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data.conversations.map((c) => c.title);
};
const searched = async (user, q) => {
  const { status, body } = await call(user, 'GET', `/conversations/search?q=${encodeURIComponent(q)}`);
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data.results.map((r) => r.title);
};
const stored = async (id) => ({
  chat: await Conversation.countDocuments({ _id: id }),
  messages: await Message.countDocuments({ conversation: id }),
});

before(async () => {
  const [{ createApp }, dbModule, redisModule, mongooseModule] = await Promise.all([
    import('../../src/app.js'),
    import('../../src/config/db.js'),
    import('../../src/config/redis.js'),
    import('mongoose'),
  ]);
  mongoose = mongooseModule.default;
  closeRedis = redisModule.closeRedis;

  await dbModule.connectDatabase();

  apiServer = http.createServer(createApp());
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${apiServer.address().port}`;

  const [{ User }, tokens, convoModule, messageModule, serviceModule] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
    import('../../src/models/Conversation.js'),
    import('../../src/models/Message.js'),
    import('../../src/services/conversation.service.js'),
  ]);
  Conversation = convoModule.Conversation;
  Message = messageModule.Message;
  service = serviceModule;

  const makeUser = async (label) => {
    const user = await User.create({
      email: `e2e-temporary-${label}-${RUN_ID}@atozasai.com`,
      name: `E2E Temporary ${label}`,
      emailVerified: true,
    });
    return { id: String(user._id), cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}` };
  };
  alice = await makeUser('alice');
  bob = await makeUser('bob');

  alice.saved = await makeChat(alice, {
    title: 'Saved garden notes',
    question: 'When should I sow marigold seeds?',
    answer: 'Sow them after the first rains.',
  });
  alice.temp = await makeChat(alice, {
    temporary: true,
    title: 'Surprise party plan',
    question: 'Help me plan a surprise party with marigold garlands.',
    answer: 'Book the hall and order the garlands a day early.',
  });
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('a chat is temporary only when asked for', () => {
  assert.equal(alice.temp.created.temporary, true);
  assert.equal(alice.saved.created.temporary, false);
});

test('a temporary chat is not in any chat list', async () => {
  assert.deepEqual(await listed(alice), ['Saved garden notes']);
  assert.deepEqual(await listed(alice, '?folder=none&archived=false&limit=50'), ['Saved garden notes']);
  assert.deepEqual(await listed(alice, '?archived=true'), []);
});

test('a temporary chat is not found by search, by title or by message', async () => {
  assert.deepEqual(await searched(alice, 'surprise party'), []);
  assert.deepEqual(await searched(alice, 'garlands'), []);
  // A word that is in both chats finds only the saved one.
  assert.deepEqual(await searched(alice, 'marigold'), ['Saved garden notes']);
});

test('its owner can still open it and read its messages while it lasts', async () => {
  const one = await call(alice, 'GET', `/conversations/${alice.temp.id}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.data.conversation.temporary, true);

  const messages = await call(alice, 'GET', `/conversations/${alice.temp.id}/messages`);
  assert.equal(messages.status, 200);
  assert.equal(messages.body.data.messages.length, 2);

  // Rating an answer and changing the answer mode keep working in it.
  const rated = await call(alice, 'POST', `/conversations/${alice.temp.id}/messages/${alice.temp.replyId}/feedback`, { feedback: 'like' });
  assert.equal(rated.status, 200);
  const mode = await call(alice, 'PATCH', `/conversations/${alice.temp.id}`, { title: 'Party' });
  assert.equal(mode.status, 200);
  await Conversation.updateOne({ _id: alice.temp.id }, { title: 'Surprise party plan' });
});

test('another user cannot reach it', async () => {
  assert.equal((await call(bob, 'GET', `/conversations/${alice.temp.id}`)).status, 404);
  assert.equal((await call(bob, 'GET', `/conversations/${alice.temp.id}/messages`)).status, 404);
  assert.equal((await call(bob, 'DELETE', `/conversations/${alice.temp.id}`)).status, 404);
  assert.deepEqual(await stored(alice.temp.id), { chat: 1, messages: 2 });
});

test('a temporary chat cannot be pinned, archived, tagged or put in a folder', async () => {
  const folder = await call(alice, 'POST', '/folders', { name: 'Plans' });
  assert.equal(folder.status, 201);
  const folderId = folder.body.data.folder.id;

  for (const patch of [{ pinned: true }, { archived: true }, { folder: folderId }, { tags: ['party'] }]) {
    const res = await call(alice, 'PATCH', `/conversations/${alice.temp.id}`, patch);
    assert.equal(res.status, 400, JSON.stringify(patch));
    assert.equal(res.body.error.code, 'TEMPORARY_CHAT');
  }
  const after = await Conversation.findById(alice.temp.id).lean();
  assert.deepEqual(
    { pinned: after.pinned, archived: after.archived, folder: after.folder, tags: after.tags },
    { pinned: false, archived: false, folder: null, tags: [] },
  );

  // The same changes still work on a saved chat.
  assert.equal((await call(alice, 'PATCH', `/conversations/${alice.saved.id}`, { folder: folderId })).status, 200);
  assert.equal((await call(alice, 'PATCH', `/conversations/${alice.saved.id}`, { folder: null, pinned: true })).status, 200);
  assert.equal((await call(alice, 'PATCH', `/conversations/${alice.saved.id}`, { pinned: false })).status, 200);
  const folders = await call(alice, 'GET', '/folders');
  assert.equal(folders.body.data.folders[0].count, 0);
});

test('a temporary chat cannot be shared or have a message marked private', async () => {
  const share = await call(alice, 'POST', `/conversations/${alice.temp.id}/share`, {});
  assert.equal(share.status, 400);
  assert.equal(share.body.error.code, 'TEMPORARY_CHAT');
  assert.equal((await Conversation.findById(alice.temp.id).lean()).shareToken, null);

  const priv = await call(alice, 'POST', `/conversations/${alice.temp.id}/messages/${alice.temp.askId}/private`);
  assert.equal(priv.status, 400);
  assert.equal(priv.body.error.code, 'TEMPORARY_CHAT');
  assert.equal((await Message.findById(alice.temp.askId).lean()).isPrivate, false);
});

test('deleting a temporary chat erases it and its messages for good', async () => {
  const res = await call(alice, 'DELETE', `/conversations/${alice.temp.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(await stored(alice.temp.id), { chat: 0, messages: 0 });
  assert.equal((await call(alice, 'GET', `/conversations/${alice.temp.id}`)).status, 404);
  // Deleting it again is refused, not an error on the server.
  assert.equal((await call(alice, 'DELETE', `/conversations/${alice.temp.id}`)).status, 404);
});

test('deleting a saved chat still only hides it, as before', async () => {
  const chat = await makeChat(alice, { title: 'Old shopping list', question: 'Rice and dal.', answer: 'Noted.' });
  assert.equal((await call(alice, 'DELETE', `/conversations/${chat.id}`)).status, 200);
  assert.deepEqual(await stored(chat.id), { chat: 1, messages: 2 });
  assert.notEqual((await Conversation.findById(chat.id).lean()).deletedAt, null);
  assert.deepEqual(await listed(alice), ['Saved garden notes']);
});

test('temporary chats left behind are erased once idle for a day; nothing else is', async () => {
  const fresh = await makeChat(alice, { temporary: true, title: 'Fresh temp', question: 'q', answer: 'a', idleMs: 2 * HOUR });
  const stale = await makeChat(alice, { temporary: true, title: 'Stale temp', question: 'q', answer: 'a', idleMs: 25 * HOUR });
  const bobStale = await makeChat(bob, { temporary: true, title: 'Bob stale temp', question: 'q', answer: 'a', idleMs: 30 * HOUR });
  const oldSaved = await makeChat(alice, { title: 'Very old saved chat', question: 'q', answer: 'a', idleMs: 900 * HOUR });

  // For one user: only that user's stale temporary chats go.
  assert.equal(await service.purgeStaleTemporaryChats({ userId: alice.id }), 1);
  assert.deepEqual(await stored(stale.id), { chat: 0, messages: 0 });
  assert.deepEqual(await stored(fresh.id), { chat: 1, messages: 2 });
  assert.deepEqual(await stored(bobStale.id), { chat: 1, messages: 2 });
  assert.deepEqual(await stored(oldSaved.id), { chat: 1, messages: 2 });

  // For everyone (the worker's hourly sweep).
  assert.equal(await service.purgeStaleTemporaryChats(), 1);
  assert.deepEqual(await stored(bobStale.id), { chat: 0, messages: 0 });
  assert.deepEqual(await stored(fresh.id), { chat: 1, messages: 2 });
  assert.deepEqual(await stored(oldSaved.id), { chat: 1, messages: 2 });
  assert.equal(await service.purgeStaleTemporaryChats(), 0);

  await call(alice, 'DELETE', `/conversations/${fresh.id}`);
});

test('opening the chat list clears that user\'s abandoned temporary chats', async () => {
  const stale = await makeChat(alice, { temporary: true, title: 'Forgotten temp', question: 'q', answer: 'a', idleMs: 48 * HOUR });
  const bobStale = await makeChat(bob, { temporary: true, title: 'Bob forgotten temp', question: 'q', answer: 'a', idleMs: 48 * HOUR });

  assert.ok((await listed(alice, '?folder=none&archived=false&limit=50')).includes('Saved garden notes'));
  // The clean-up runs beside the list request; give it a moment.
  for (let i = 0; i < 40 && (await stored(stale.id)).chat; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual(await stored(stale.id), { chat: 0, messages: 0 });
  assert.deepEqual(await stored(bobStale.id), { chat: 1, messages: 2 });
  assert.deepEqual(await stored(alice.saved.id), { chat: 1, messages: 2 });
});
