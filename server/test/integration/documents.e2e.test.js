import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of attaching a file while the embedding server is down, and
 * of what happens when it comes back.
 *
 * Reproduces the production failure: with nothing listening on the embedding
 * port, `POST /rag/documents/upload` answered 503 "Embedding service
 * unreachable: fetch failed" and the file could not be attached to the chat.
 *
 * The embedding server is a mock that is started part-way through, so the same
 * run covers the outage, the recovery and the catch-up.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');
const DIMENSIONS = 8;
const EMBED_PORT = await reservePort();

/** Finds a free localhost port by binding and immediately releasing one. */
async function reservePort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_docs_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-docs-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'true';
process.env.EMBEDDING_BASE_URL = `http://127.0.0.1:${EMBED_PORT}`;
process.env.EMBEDDING_DIMENSIONS = String(DIMENSIONS);
process.env.RAG_ENABLED = 'true';

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let cookies = '';
let mockEmbeddings = null;
let Document;
let DocumentChunk;
let ingest;

/** Stand-in for the llama-server embedding instance. */
function startMockEmbeddings() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'ok' }));
      }
      if (req.url === '/v1/embeddings') {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk;
        });
        req.on('end', () => {
          const { input = [] } = JSON.parse(raw || '{}');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              data: input.map((_, index) => ({ index, embedding: Array(DIMENSIONS).fill(1) })),
            }),
          );
        });
        return undefined;
      }
      res.writeHead(404);
      return res.end();
    });
    server.listen(EMBED_PORT, '127.0.0.1', () => resolve(server));
  });
}

/** Uploads a small text file the way the chat composer does (multipart). */
async function uploadText(name, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/plain' }), name);
  form.append('title', name);
  const res = await fetch(`${baseUrl}/api/v1/rag/documents/upload`, {
    method: 'POST',
    headers: { Cookie: cookies },
    body: form,
  });
  return { status: res.status, body: await res.json() };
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

  const user = await User.create({
    email: `e2e-docs-${RUN_ID}@atozasai.com`,
    name: 'E2E Documents',
    emailVerified: true,
  });
  cookies = `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}`;
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  mockEmbeddings?.closeAllConnections?.();
  await new Promise((resolve) => (mockEmbeddings ? mockEmbeddings.close(resolve) : resolve()));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

const OUTAGE_TEXT =
  'Quarterly invoice INV-7731 for Meridian Traders. The total payable amount is 48,250 rupees, due on the fifteenth.';

test('attaching a file works while the embedding server is down', async () => {
  const { status, body } = await uploadText('invoice.txt', OUTAGE_TEXT);

  assert.equal(status, 201, `upload was refused: ${JSON.stringify(body.error)}`);
  // What the chat turn needs: the extracted text.
  assert.equal(body.data.content, OUTAGE_TEXT);
  assert.equal(body.data.document.status, 'ready');
  assert.equal(body.data.document.embedded, false);
  assert.ok(body.data.document.chunkCount > 0);

  const chunks = await DocumentChunk.find({ document: body.data.document.id }).select('+embedding').lean();
  assert.ok(chunks.length > 0, 'the text was not stored');
  assert.ok(chunks.every((c) => !c.embedding?.length), 'no vectors can exist during an outage');
});

test('a file stored during the outage is still found by keyword search', async () => {
  const res = await fetch(`${baseUrl}/api/v1/rag/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookies },
    body: JSON.stringify({ query: 'Meridian Traders invoice INV-7731' }),
  });
  const body = await res.json();

  assert.equal(res.status, 200, JSON.stringify(body.error));
  assert.ok(
    body.data.sources.some((s) => s.title === 'invoice.txt'),
    'the document uploaded during the outage is not retrievable',
  );
});

test('attaching the same file again does not fail or duplicate it', async () => {
  const { status, body } = await uploadText('invoice.txt', OUTAGE_TEXT);

  assert.equal(status, 200);
  assert.equal(body.data.reused, true);
  assert.equal(body.data.content, OUTAGE_TEXT);
  assert.equal(await Document.countDocuments({ deletedAt: null }), 1);
});

test('a document left "failed" by an earlier outage is indexed on the next attach', async () => {
  // This is what the old code left behind for every attach during an outage.
  const text = 'Warranty card for the Aravind water purifier, serial AWP-55120, valid for two years.';
  const owner = (await Document.findOne({ deletedAt: null })).owner;
  const failed = await Document.create({
    owner,
    title: 'warranty.txt',
    contentHash: ingest.hashContent(text),
    status: 'failed',
    error: 'Embedding service unreachable: fetch failed',
    embeddingModel: 'qwen3-embedding-0.6b',
  });

  const { status, body } = await uploadText('warranty.txt', text);

  assert.equal(status, 201, JSON.stringify(body.error));
  assert.equal(body.data.document.id, String(failed._id), 'the failed row must be reused, not duplicated');
  assert.equal(body.data.document.status, 'ready');
  assert.ok(body.data.document.chunkCount > 0, 'a failed document must not be returned as if it were indexed');
  assert.equal(body.data.reused, false);
});

test('once the embedding server is back, new files are embedded and the waiting ones catch up', async () => {
  mockEmbeddings = await startMockEmbeddings();

  const { status, body } = await uploadText(
    'notes.txt',
    'Meeting notes: the Hubli warehouse moves to the new address on the first of next month.',
  );
  assert.equal(status, 201, JSON.stringify(body.error));
  assert.equal(body.data.document.embedded, true);

  // The upload starts the catch-up in the background; run it to completion here.
  let remaining = Infinity;
  for (let i = 0; i < 20 && remaining > 0; i += 1) {
    ({ remaining } = await ingest.backfillEmbeddings());
    if (remaining > 0) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(remaining, 0, 'documents stored during the outage were never embedded');

  const docs = await Document.find({ deletedAt: null }).lean();
  assert.equal(docs.length, 3);
  assert.ok(docs.every((d) => d.status === 'ready' && d.embeddingModel), 'every document must end up embedded');

  const chunks = await DocumentChunk.find({ deletedAt: null }).select('+embedding').lean();
  assert.ok(chunks.length >= 3);
  assert.ok(
    chunks.every((c) => c.embedding?.length === DIMENSIONS),
    'every chunk must have a vector after the catch-up',
  );
});
