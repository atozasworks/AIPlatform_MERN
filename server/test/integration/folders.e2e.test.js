import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of chat folders and chat search: creating, renaming and
 * deleting folders, filing chats in them, listing by folder, searching titles
 * and message text, and that one user never reaches another user's folders or
 * chats.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_folders_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-folders-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let Conversation;
let Message;
let Folder;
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

let clock = Date.parse('2026-11-01T10:00:00Z');
/** A chat with a question and an answer, each call a minute later than the last. */
async function makeChat(user, title, question, answer, extra = {}) {
  clock += 60_000;
  const at = new Date(clock);
  const convo = await Conversation.create({
    user: user.id,
    title,
    provider: 'llamacpp',
    model: 'test-model',
    lastMessageAt: at,
    ...extra,
  });
  const ask = await Message.create({
    conversation: convo._id,
    user: user.id,
    role: 'user',
    content: question,
    createdAt: at,
  });
  const reply = await Message.create({
    conversation: convo._id,
    user: user.id,
    role: 'assistant',
    content: answer,
    parentMessage: ask._id,
    createdAt: new Date(clock + 1000),
  });
  return { id: String(convo._id), askId: String(ask._id), replyId: String(reply._id) };
}

const titles = (body) => body.data.conversations.map((c) => c.title);
async function search(user, q) {
  const { status, body } = await call(user, 'GET', `/conversations/search?q=${encodeURIComponent(q)}`);
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data.results;
}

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

  const [{ User }, tokens, convoModule, messageModule, folderModule] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
    import('../../src/models/Conversation.js'),
    import('../../src/models/Message.js'),
    import('../../src/models/Folder.js'),
  ]);
  Conversation = convoModule.Conversation;
  Message = messageModule.Message;
  Folder = folderModule.Folder;

  const makeUser = async (label) => {
    const user = await User.create({
      email: `e2e-folders-${label}-${RUN_ID}@atozasai.com`,
      name: `E2E Folders ${label}`,
      emailVerified: true,
    });
    return { id: String(user._id), cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}` };
  };
  alice = await makeUser('alice');
  bob = await makeUser('bob');

  alice.leave = await makeChat(alice, 'Leave policy questions', 'How many days of paid leave do I get?', 'You get **18 days** of paid leave every year.');
  alice.recipe = await makeChat(alice, 'Dinner ideas', 'Give me a recipe for bisi bele bath.', 'Cook rice and toor dal, then add tamarind and the spice powder.');
  alice.trip = await makeChat(alice, 'Mysuru trip plan', 'Plan two days in Mysuru.', 'Day one: the palace and Chamundi hill. Day two: the zoo.');
  bob.secret = await makeChat(bob, 'Bob private notes', 'Where is my paid leave form kept?', 'Your tamarind supplier invoice is in the blue file.');
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('folders and search need a signed-in user', async () => {
  assert.equal((await call(null, 'GET', '/folders')).status, 401);
  assert.equal((await call(null, 'POST', '/folders', { name: 'Work' })).status, 401);
  assert.equal((await call(null, 'GET', '/conversations/search?q=leave')).status, 401);
});

test('a new user has no folders, and every chat is outside folders', async () => {
  const { status, body } = await call(alice, 'GET', '/folders');
  assert.equal(status, 200);
  assert.deepEqual(body.data.folders, []);

  const unfiled = await call(alice, 'GET', '/conversations?archived=false&folder=none');
  assert.deepEqual(titles(unfiled.body), ['Mysuru trip plan', 'Dinner ideas', 'Leave policy questions']);
});

test('folders can be created, are listed by name, and names cannot repeat', async () => {
  const work = await call(alice, 'POST', '/folders', { name: '  Work  ' });
  assert.equal(work.status, 201, JSON.stringify(work.body.error));
  assert.equal(work.body.data.folder.name, 'Work');
  assert.equal(work.body.data.folder.count, 0);
  alice.work = work.body.data.folder.id;

  const home = await call(alice, 'POST', '/folders', { name: 'home' });
  assert.equal(home.status, 201);
  alice.home = home.body.data.folder.id;

  const again = await call(alice, 'POST', '/folders', { name: 'WORK' });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'FOLDER_NAME_TAKEN');

  const list = await call(alice, 'GET', '/folders');
  assert.deepEqual(
    list.body.data.folders.map((f) => [f.name, f.count]),
    [['home', 0], ['Work', 0]],
  );

  // Another user may use the same name, and sees only their own folders.
  const bobs = await call(bob, 'POST', '/folders', { name: 'Work' });
  assert.equal(bobs.status, 201);
  bob.work = bobs.body.data.folder.id;
  const bobList = await call(bob, 'GET', '/folders');
  assert.deepEqual(bobList.body.data.folders.map((f) => f.id), [bob.work]);
});

test('a folder needs a real name', async () => {
  for (const name of ['', '   ', 'x'.repeat(61), '<b>Work</b>', 'Line\nbreak']) {
    const { status } = await call(alice, 'POST', '/folders', { name });
    assert.equal(status, 400, `accepted ${JSON.stringify(name)}`);
  }
  assert.equal((await call(alice, 'POST', '/folders', {})).status, 400);
  assert.equal((await call(alice, 'POST', '/folders', { name: 'Ok', user: bob.id })).status, 400);
  assert.equal(await Folder.countDocuments({ user: alice.id }), 2);
});

test('a chat can be filed in a folder, and then leaves the list of unfiled chats', async () => {
  const moved = await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { folder: alice.work });
  assert.equal(moved.status, 200, JSON.stringify(moved.body.error));
  assert.equal(moved.body.data.conversation.folder, alice.work);
  await call(alice, 'PATCH', `/conversations/${alice.trip.id}`, { folder: alice.work });

  const inWork = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.work}`);
  assert.deepEqual(titles(inWork.body), ['Mysuru trip plan', 'Leave policy questions']);
  const inHome = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.home}`);
  assert.deepEqual(titles(inHome.body), []);
  const unfiled = await call(alice, 'GET', '/conversations?archived=false&folder=none');
  assert.deepEqual(titles(unfiled.body), ['Dinner ideas']);
  // Without the filter the list is what it always was: every chat.
  const all = await call(alice, 'GET', '/conversations?archived=false');
  assert.equal(all.body.data.conversations.length, 3);

  const folders = await call(alice, 'GET', '/folders');
  assert.deepEqual(
    folders.body.data.folders.map((f) => [f.name, f.count]),
    [['home', 0], ['Work', 2]],
  );
});

test('inside a folder, chats come newest first and page without gaps, pinned or not', async () => {
  await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { pinned: true });
  const first = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.work}&limit=1`);
  assert.deepEqual(titles(first.body), ['Mysuru trip plan']);
  assert.equal(first.body.meta.hasMore, true);
  const second = await call(
    alice,
    'GET',
    `/conversations?archived=false&folder=${alice.work}&limit=1&cursor=${encodeURIComponent(first.body.meta.nextCursor)}`,
  );
  assert.deepEqual(titles(second.body), ['Leave policy questions']);
  assert.equal(second.body.meta.hasMore, false);
  await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { pinned: false });
});

test('an archived chat is not counted or listed in its folder, and returns to it when restored', async () => {
  await call(alice, 'PATCH', `/conversations/${alice.trip.id}`, { archived: true });
  const inWork = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.work}`);
  assert.deepEqual(titles(inWork.body), ['Leave policy questions']);
  const folders = await call(alice, 'GET', '/folders');
  assert.equal(folders.body.data.folders.find((f) => f.id === alice.work).count, 1);
  const archived = await call(alice, 'GET', '/conversations?archived=true');
  assert.deepEqual(titles(archived.body), ['Mysuru trip plan']);

  await call(alice, 'PATCH', `/conversations/${alice.trip.id}`, { archived: false });
  const back = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.work}`);
  assert.deepEqual(titles(back.body), ['Mysuru trip plan', 'Leave policy questions']);
});

test('a chat can only be filed in a folder that exists and belongs to the same user', async () => {
  const intoBobs = await call(alice, 'PATCH', `/conversations/${alice.recipe.id}`, { folder: bob.work });
  assert.equal(intoBobs.status, 404);
  const missing = await call(alice, 'PATCH', `/conversations/${alice.recipe.id}`, { folder: 'a'.repeat(24) });
  assert.equal(missing.status, 404);
  const notAnId = await call(alice, 'PATCH', `/conversations/${alice.recipe.id}`, { folder: 'Work' });
  assert.equal(notAnId.status, 400);
  assert.equal((await Conversation.findById(alice.recipe.id).lean()).folder, null);

  // Nor can one user file, list or search another user's chat.
  const bobsChat = await call(alice, 'PATCH', `/conversations/${bob.secret.id}`, { folder: alice.work });
  assert.equal(bobsChat.status, 404);
  const peek = await call(bob, 'GET', `/conversations?archived=false&folder=${alice.work}`);
  assert.deepEqual(titles(peek.body), []);
  assert.equal((await call(alice, 'GET', '/conversations?folder=Work')).status, 400);
});

test('a folder can be renamed by its owner only, and not to a name already used', async () => {
  const renamed = await call(alice, 'PATCH', `/folders/${alice.work}`, { name: 'Office' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body.error));
  assert.equal(renamed.body.data.folder.name, 'Office');
  assert.equal(renamed.body.data.folder.count, 2);
  // The chats stay in it: they point at the folder, not at its name.
  const inside = await call(alice, 'GET', `/conversations?archived=false&folder=${alice.work}`);
  assert.equal(inside.body.data.conversations.length, 2);

  // Changing only the letter case of its own name is allowed.
  assert.equal((await call(alice, 'PATCH', `/folders/${alice.work}`, { name: 'OFFICE' })).status, 200);
  assert.equal((await call(alice, 'PATCH', `/folders/${alice.work}`, { name: 'Home' })).status, 409);
  assert.equal((await call(alice, 'PATCH', `/folders/${alice.work}`, { name: '' })).status, 400);

  assert.equal((await call(bob, 'PATCH', `/folders/${alice.work}`, { name: 'Taken' })).status, 404);
  assert.equal((await call(bob, 'DELETE', `/folders/${alice.work}`)).status, 404);
  assert.equal((await Folder.findById(alice.work).lean()).name, 'OFFICE');
});

test('search finds chats by title and by what was said, for the owner only', async () => {
  const byTitle = await search(alice, 'mysuru');
  assert.equal(byTitle.length, 1);
  assert.equal(byTitle[0].id, alice.trip.id);
  assert.equal(byTitle[0].match.in, 'title');
  assert.equal(byTitle[0].folder, alice.work);
  // The word is also in the question, so a line from the chat is shown too.
  assert.match(byTitle[0].match.snippet, /Mysuru/);

  const byAnswer = await search(alice, 'TAMARIND');
  assert.equal(byAnswer.length, 1);
  assert.equal(byAnswer[0].id, alice.recipe.id);
  assert.deepEqual(
    { in: byAnswer[0].match.in, role: byAnswer[0].match.role, messageId: byAnswer[0].match.messageId },
    { in: 'message', role: 'assistant', messageId: alice.recipe.replyId },
  );
  assert.match(byAnswer[0].match.snippet, /tamarind/);
  assert.equal(byAnswer[0].folder, null);

  // Bob's chat mentions paid leave and tamarind too; Alice never sees it.
  const leave = await search(alice, 'paid leave');
  assert.deepEqual(leave.map((r) => r.id), [alice.leave.id]);
  assert.equal(leave[0].match.snippet, 'You get 18 days of paid leave every year.');
  for (const r of [...byTitle, ...byAnswer, ...leave]) assert.notEqual(r.id, bob.secret.id);
  assert.deepEqual((await search(bob, 'bisi bele')), []);
  assert.deepEqual((await search(bob, 'paid leave')).map((r) => r.id), [bob.secret.id]);

  assert.deepEqual(await search(alice, 'no such words anywhere'), []);
});

test('search puts title matches first and gives one result per chat', async () => {
  // "leave" is in one title, and in the messages of that same chat.
  const extra = await makeChat(alice, 'Weekend', 'Can I leave early on Friday?', 'Yes, you may leave at four.');
  const results = await search(alice, 'leave');
  assert.deepEqual(results.map((r) => r.id), [alice.leave.id, extra.id]);
  assert.deepEqual(results.map((r) => r.match.in), ['title', 'message']);
  // The newest matching message of the chat is the one quoted.
  assert.equal(results[1].match.messageId, extra.replyId);
  await call(alice, 'DELETE', `/conversations/${extra.id}`);
  assert.deepEqual((await search(alice, 'leave early')), []);
});

test('search leaves out private messages, unfinished answers and the text of attached files', async () => {
  const chat = await makeChat(
    alice,
    'Bank details',
    'Read this statement.\n\n--- Attached file: statement.pdf ---\nAccount holder zebracrossing, balance 900.',
    'The statement is for one account.',
  );
  // The hidden file text is not searched or quoted.
  assert.deepEqual(await search(alice, 'zebracrossing'), []);

  const secret = await Message.create({
    conversation: chat.id,
    user: alice.id,
    role: 'user',
    content: 'My locker code is quokkapassword.',
    parentMessage: chat.replyId,
    isPrivate: true,
    privateCode: `E2E${RUN_ID}`.toUpperCase(),
  });
  assert.deepEqual(await search(alice, 'quokkapassword'), []);

  await Message.create({
    conversation: chat.id,
    user: alice.id,
    role: 'assistant',
    content: 'Half an answer about narwhalfacts that failed',
    parentMessage: secret._id,
    status: 'error',
  });
  assert.deepEqual(await search(alice, 'narwhalfacts'), []);

  // What can be seen in that chat is still found.
  const visible = await search(alice, 'read this statement');
  assert.deepEqual(visible.map((r) => r.id), [chat.id]);
  assert.equal(visible[0].match.snippet, 'Read this statement.');
});

test('search treats the words as plain text and refuses very short or very long ones', async () => {
  // A pattern is only ever looked for literally.
  assert.deepEqual(await search(alice, '.*'), []);
  assert.deepEqual(await search(alice, '(a+)+$'), []);
  assert.equal((await search(alice, '18 days')).length, 1);

  assert.equal((await call(alice, 'GET', '/conversations/search?q=a')).status, 400);
  assert.equal((await call(alice, 'GET', '/conversations/search')).status, 400);
  assert.equal((await call(alice, 'GET', `/conversations/search?q=${'x'.repeat(101)}`)).status, 400);
  assert.equal((await call(alice, 'GET', '/conversations/search?q=leave&limit=0')).status, 400);
  const one = await call(alice, 'GET', '/conversations/search?q=e&limit=1');
  assert.equal(one.status, 400);
  const limited = await call(alice, 'GET', '/conversations/search?q=th&limit=1');
  assert.equal(limited.body.data.results.length, 1);
});

test('archived chats are found and marked, deleted chats are not', async () => {
  await call(alice, 'PATCH', `/conversations/${alice.recipe.id}`, { archived: true });
  const archived = await search(alice, 'bisi bele');
  assert.deepEqual(archived.map((r) => [r.id, r.archived]), [[alice.recipe.id, true]]);
  await call(alice, 'PATCH', `/conversations/${alice.recipe.id}`, { archived: false });
});

test('deleting a folder keeps its chats and takes them out of the folder', async () => {
  await call(alice, 'PATCH', `/conversations/${alice.trip.id}`, { archived: true });
  const removed = await call(alice, 'DELETE', `/folders/${alice.work}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body.error));
  assert.deepEqual(removed.body.data, { id: alice.work, released: 2 });

  const folders = await call(alice, 'GET', '/folders');
  assert.deepEqual(folders.body.data.folders.map((f) => f.name), ['home']);
  // Both chats still exist, the archived one included, and neither points at the gone folder.
  for (const id of [alice.leave.id, alice.trip.id]) {
    const convo = await Conversation.findById(id).lean();
    assert.equal(convo.deletedAt, null);
    assert.equal(convo.folder, null);
  }
  const unfiled = await call(alice, 'GET', '/conversations?archived=false&folder=none');
  assert.ok(titles(unfiled.body).includes('Leave policy questions'));
  assert.equal(await Message.countDocuments({ conversation: alice.leave.id, deletedAt: null }), 2);

  assert.equal((await call(alice, 'DELETE', `/folders/${alice.work}`)).status, 404);
  assert.equal((await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { folder: alice.work })).status, 404);
  // Bob's folder of the same original name is untouched.
  assert.equal((await call(bob, 'GET', '/folders')).body.data.folders.length, 1);
});

test('a chat is taken out of a folder by setting no folder', async () => {
  await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { folder: alice.home });
  const out = await call(alice, 'PATCH', `/conversations/${alice.leave.id}`, { folder: null });
  assert.equal(out.status, 200);
  assert.equal(out.body.data.conversation.folder, null);
  const folders = await call(alice, 'GET', '/folders');
  assert.equal(folders.body.data.folders[0].count, 0);
});

test('the number of folders is limited', async () => {
  const { MAX_FOLDERS_PER_USER } = await import('../../src/services/folder.service.js');
  const have = await Folder.countDocuments({ user: bob.id });
  await Folder.insertMany(
    Array.from({ length: MAX_FOLDERS_PER_USER - have }, (_, i) => ({ user: bob.id, name: `Filler ${i}` })),
  );
  const over = await call(bob, 'POST', '/folders', { name: 'One too many' });
  assert.equal(over.status, 400);
  assert.equal(over.body.error.code, 'FOLDER_LIMIT_REACHED');
});
