import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of the "My documents" library API: the user's own list and
 * allowance, renaming, deleting, and that one user cannot touch another's
 * documents.
 *
 * Embedding is switched off here, so documents are stored for keyword search
 * only. That keeps the run independent of any embedding server.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');
const LIMIT = 3;

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_library_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-library-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';
process.env.RAG_ENABLED = 'true';
process.env.RAG_MAX_DOCUMENTS_PER_USER = String(LIMIT);

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let Document;
let DocumentChunk;
let ingest;
let alice;
let bob;

const RENT_TEXT =
  'Rental agreement for flat 4B, Jayanagar. The monthly rent is 18,500 rupees and the deposit is ten months of rent.';
const SYLLABUS_TEXT =
  'Syllabus for the second semester: photosynthesis, cell division and the structure of the leaf.';

async function call(user, method, path, body) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(user ? { Cookie: user.cookie } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function uploadText(user, name, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/plain' }), name);
  form.append('title', name);
  const res = await fetch(`${baseUrl}/api/v1/rag/documents/upload`, {
    method: 'POST',
    headers: { Cookie: user.cookie },
    body: form,
  });
  return { status: res.status, body: await res.json() };
}

async function searchTitles(user, query) {
  const { status, body } = await call(user, 'POST', '/rag/search', { query });
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data.sources.map((s) => s.title);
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

  const [{ User }, tokens, documentModule, chunkModule, ingestModule] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
    import('../../src/models/Document.js'),
    import('../../src/models/DocumentChunk.js'),
    import('../../src/services/rag/ingest.js'),
  ]);
  Document = documentModule.Document;
  DocumentChunk = chunkModule.DocumentChunk;
  ingest = ingestModule;

  // A brand-new database builds its indexes in the background. Keyword search
  // needs the text index, so wait for it rather than race it.
  await Promise.all([Document.init(), DocumentChunk.init()]);

  const makeUser = async (label) => {
    const user = await User.create({
      email: `e2e-library-${label}-${RUN_ID}@atozasai.com`,
      name: `E2E Library ${label}`,
      emailVerified: true,
    });
    return { id: String(user._id), cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}` };
  };
  alice = await makeUser('alice');
  bob = await makeUser('bob');
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('the library needs a signed-in user', async () => {
  const list = await call(null, 'GET', '/rag/documents?mine=true');
  assert.equal(list.status, 401);
  const rename = await call(null, 'PATCH', `/rag/documents/${'a'.repeat(24)}`, { title: 'x' });
  assert.equal(rename.status, 401);
});

test('an empty library reports nothing used', async () => {
  const { status, body } = await call(alice, 'GET', '/rag/documents?mine=true');
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.deepEqual(body.data.documents, []);
  assert.deepEqual(body.data.usage, { used: 0, limit: LIMIT });
});

test('"mine" lists only the caller\'s own documents, with what is used', async () => {
  const rent = await uploadText(alice, 'rent.txt', RENT_TEXT);
  assert.equal(rent.status, 201, JSON.stringify(rent.body.error));
  const syllabus = await uploadText(alice, 'syllabus.txt', SYLLABUS_TEXT);
  assert.equal(syllabus.status, 201, JSON.stringify(syllabus.body.error));

  // Shared content that is not Alice's, as an administrator would publish it.
  await ingest.ingestDocument({
    user: { _id: bob.id, roles: ['admin'] },
    title: 'Public help page',
    content: 'How to reset your password: open Settings and choose Reset password.',
    visibility: 'public',
    sourceType: 'help',
  });

  const mine = await call(alice, 'GET', '/rag/documents?mine=true');
  assert.equal(mine.status, 200, JSON.stringify(mine.body.error));
  assert.deepEqual(mine.body.data.documents.map((d) => d.title).sort(), ['rent.txt', 'syllabus.txt']);
  assert.deepEqual(mine.body.data.usage, { used: 2, limit: LIMIT });

  const doc = mine.body.data.documents.find((d) => d.title === 'rent.txt');
  assert.equal(doc.owned, true);
  assert.equal(doc.status, 'ready');
  assert.equal(doc.embedded, false, 'embedding is off, so the document is keyword-only');
  assert.equal(doc.error, null);
  assert.equal(doc.byteSize, Buffer.byteLength(RENT_TEXT, 'utf8'));
  assert.ok(doc.chunkCount > 0);
  assert.ok(doc.createdAt);

  // The existing list (no "mine") is unchanged: it still includes shared content.
  const all = await call(alice, 'GET', '/rag/documents');
  assert.equal(all.status, 200);
  assert.ok(all.body.data.documents.some((d) => d.title === 'Public help page' && d.owned === false));
  assert.equal(all.body.data.documents.length, 3);

  // Bob owns one document; none of Alice's are his.
  const bobs = await call(bob, 'GET', '/rag/documents?mine=true');
  assert.deepEqual(bobs.body.data.documents.map((d) => d.title), ['Public help page']);
});

test('renaming changes the name everywhere it is shown and searched', async () => {
  const before = await call(alice, 'GET', '/rag/documents?mine=true');
  const doc = before.body.data.documents.find((d) => d.title === 'rent.txt');

  const { status, body } = await call(alice, 'PATCH', `/rag/documents/${doc.id}`, {
    title: '  Jayanagar flat agreement  ',
  });
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.document.id, doc.id);
  assert.equal(body.data.document.title, 'Jayanagar flat agreement');

  const stored = await Document.findById(doc.id).lean();
  assert.equal(stored.title, 'Jayanagar flat agreement');
  const chunks = await DocumentChunk.find({ document: doc.id }).lean();
  assert.ok(chunks.length > 0);
  assert.ok(
    chunks.every((c) => c.documentTitle === 'Jayanagar flat agreement'),
    'citations read the name from the chunks, so they must be renamed too',
  );

  const titles = await searchTitles(alice, 'monthly rent deposit Jayanagar');
  assert.ok(titles.includes('Jayanagar flat agreement'), `search returned ${JSON.stringify(titles)}`);
  assert.ok(!titles.includes('rent.txt'));

  // Renaming does not use up or free any allowance.
  const afterRename = await call(alice, 'GET', '/rag/documents?mine=true');
  assert.deepEqual(afterRename.body.data.usage, { used: 2, limit: LIMIT });
});

test('a rename needs a real name and a real document', async () => {
  const list = await call(alice, 'GET', '/rag/documents?mine=true');
  const doc = list.body.data.documents[0];

  const empty = await call(alice, 'PATCH', `/rag/documents/${doc.id}`, { title: '   ' });
  assert.equal(empty.status, 400);
  const tooLong = await call(alice, 'PATCH', `/rag/documents/${doc.id}`, { title: 'x'.repeat(301) });
  assert.equal(tooLong.status, 400);
  const badId = await call(alice, 'PATCH', '/rag/documents/not-an-id', { title: 'x' });
  assert.equal(badId.status, 400);
  const missing = await call(alice, 'PATCH', `/rag/documents/${'a'.repeat(24)}`, { title: 'x' });
  assert.equal(missing.status, 404);

  const unchanged = await Document.findById(doc.id).lean();
  assert.equal(unchanged.title, doc.title);
});

test('one user cannot rename or delete another user\'s document', async () => {
  const list = await call(alice, 'GET', '/rag/documents?mine=true');
  const doc = list.body.data.documents.find((d) => d.title === 'syllabus.txt');

  const rename = await call(bob, 'PATCH', `/rag/documents/${doc.id}`, { title: 'taken over' });
  assert.equal(rename.status, 403);
  const remove = await call(bob, 'DELETE', `/rag/documents/${doc.id}`);
  assert.equal(remove.status, 403);

  const stored = await Document.findById(doc.id).lean();
  assert.equal(stored.title, 'syllabus.txt');
  assert.equal(stored.deletedAt, null);

  // Nor can Bob find its text.
  const titles = await searchTitles(bob, 'photosynthesis cell division');
  assert.ok(!titles.includes('syllabus.txt'), 'a private document leaked to another user');
});

test('a full library refuses new files until one is deleted', async () => {
  const third = await uploadText(alice, 'recipe.txt', 'Bisi bele bath: rice, toor dal, tamarind and the spice powder.');
  assert.equal(third.status, 201, JSON.stringify(third.body.error));

  const full = await call(alice, 'GET', '/rag/documents?mine=true');
  assert.deepEqual(full.body.data.usage, { used: LIMIT, limit: LIMIT });

  const refused = await uploadText(alice, 'extra.txt', 'A fourth file that does not fit in the allowance.');
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'DOCUMENT_LIMIT_REACHED');

  // A file that is already in the library is still accepted for a chat turn.
  const again = await uploadText(alice, 'syllabus.txt', SYLLABUS_TEXT);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.reused, true);
});

test('deleting removes the document from the list, from search and from the allowance', async () => {
  const list = await call(alice, 'GET', '/rag/documents?mine=true');
  const doc = list.body.data.documents.find((d) => d.title === 'syllabus.txt');
  assert.ok((await searchTitles(alice, 'photosynthesis cell division')).includes('syllabus.txt'));

  const { status, body } = await call(alice, 'DELETE', `/rag/documents/${doc.id}`);
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.id, doc.id);

  const afterDelete = await call(alice, 'GET', '/rag/documents?mine=true');
  assert.ok(!afterDelete.body.data.documents.some((d) => d.id === doc.id));
  assert.deepEqual(afterDelete.body.data.usage, { used: LIMIT - 1, limit: LIMIT });
  assert.ok(!(await searchTitles(alice, 'photosynthesis cell division')).includes('syllabus.txt'));

  // A deleted document cannot be renamed or deleted again.
  assert.equal((await call(alice, 'PATCH', `/rag/documents/${doc.id}`, { title: 'x' })).status, 404);
  assert.equal((await call(alice, 'DELETE', `/rag/documents/${doc.id}`)).status, 404);

  // The freed place can be used, including for the same file.
  const back = await uploadText(alice, 'syllabus.txt', SYLLABUS_TEXT);
  assert.equal(back.status, 201, JSON.stringify(back.body.error));
  assert.equal(back.body.data.reused, false);
  assert.notEqual(back.body.data.document.id, doc.id);
});

test('a document that failed to index is listed with its reason and does not use the allowance', async () => {
  const usedBefore = (await call(alice, 'GET', '/rag/documents?mine=true')).body.data.usage.used;
  await Document.create({
    owner: alice.id,
    title: 'broken.pdf',
    contentHash: ingest.hashContent(`broken-${RUN_ID}`),
    status: 'failed',
    error: 'Could not store this file.',
  });

  const { body } = await call(alice, 'GET', '/rag/documents?mine=true');
  const failed = body.data.documents.find((d) => d.title === 'broken.pdf');
  assert.ok(failed, 'a failed document must be visible so the user can delete it');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Could not store this file.');
  assert.equal(body.data.usage.used, usedBefore);

  const removed = await call(alice, 'DELETE', `/rag/documents/${failed.id}`);
  assert.equal(removed.status, 200);
});
