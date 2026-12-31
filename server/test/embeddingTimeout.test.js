import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

/**
 * Embedding a chat question sits on the answer path; embedding a document does
 * not. They share one embedding server, so they must not share one timeout: the
 * 60 s ingest limit let a busy CPU box hold the first token for up to a minute.
 *
 * A real local HTTP server stands in for llama-server's /v1/embeddings so the
 * actual fetch, abort and error mapping are exercised.
 */

let server;
let delayMs = 0;
const timers = new Set();

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const { input = [] } = JSON.parse(body || '{}');
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (res.destroyed) return;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [3, 4, 0] })) }));
      }, delayMs);
      timers.add(timer);
      res.on('close', () => {
        clearTimeout(timer);
        timers.delete(timer);
      });
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  // env.js snapshots process.env at import time.
  process.env.EMBEDDING_ENABLED = 'true';
  process.env.EMBEDDING_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.EMBEDDING_QUERY_TIMEOUT_MS = '150';
  process.env.EMBEDDING_REQUEST_TIMEOUT_MS = '5000';
});

after(() => {
  for (const timer of timers) clearTimeout(timer);
  server.closeAllConnections?.();
  server.close();
});

test('a slow embedding server fails a query fast with EMBEDDING_TIMEOUT', async () => {
  const { embedQuery } = await import('../src/services/rag/embeddings.js');
  delayMs = 2000;

  const startedAt = Date.now();
  await assert.rejects(embedQuery('what is in my notes'), (err) => err.code === 'EMBEDDING_TIMEOUT');
  assert.ok(Date.now() - startedAt < 1500, 'query embedding must not wait for the ingest timeout');
});

test('document ingest keeps the long timeout', async () => {
  const { embedPassages } = await import('../src/services/rag/embeddings.js');
  delayMs = 400;

  const vectors = await embedPassages(['first passage', 'second passage']);
  assert.equal(vectors.length, 2);
  // Normalized at the boundary: [3, 4, 0] → [0.6, 0.8, 0].
  assert.deepEqual(vectors[0].map((v) => Math.round(v * 10) / 10), [0.6, 0.8, 0]);
});

test('a caller can still give a query a longer timeout explicitly', async () => {
  const { embedQuery } = await import('../src/services/rag/embeddings.js');
  delayMs = 300;

  const vector = await embedQuery('what is in my notes', { timeoutMs: 3000 });
  assert.equal(vector.length, 3);
});
