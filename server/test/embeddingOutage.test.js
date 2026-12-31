import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

/**
 * Attaching a file must keep working while the embedding server is down.
 *
 * The production failure this pins down: the embedding server was not running,
 * and every attach failed with "Embedding service unreachable: fetch failed" —
 * although the text had been extracted and was all the chat turn needed.
 *
 * The embedding URL here points at a port nothing listens on, so the real
 * fetch fails exactly as it did in production.
 */

let embeddings;

before(async () => {
  // Reserve a port, then free it: connecting to it is refused.
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));

  // env.js snapshots process.env at import time.
  process.env.EMBEDDING_ENABLED = 'true';
  process.env.EMBEDDING_BASE_URL = `http://127.0.0.1:${port}`;
  embeddings = await import('../src/services/rag/embeddings.js');
});

test('with the embedding server down, strict embedding still reports the outage', async () => {
  await assert.rejects(embeddings.embedPassages(['some text']), (err) => {
    assert.equal(err.code, 'EMBEDDING_UNAVAILABLE');
    assert.match(err.message, /unreachable/i);
    assert.equal(embeddings.isEmbeddingOutage(err), true);
    return true;
  });
});

test('ingest gets "no vectors" instead of an error, so the upload can go on', async () => {
  assert.equal(await embeddings.embedPassagesIfAvailable(['some text', 'more text']), null);
});

test('a timeout counts as an outage too', async () => {
  const timedOut = Object.assign(new Error('Embedding service timed out'), { code: 'EMBEDDING_TIMEOUT' });
  const result = await embeddings.embedPassagesIfAvailable(['x'], {
    enabled: true,
    embed: async () => {
      throw timedOut;
    },
  });
  assert.equal(result, null);
});

test('embeddings switched off: the server is not even called', async () => {
  let called = false;
  const result = await embeddings.embedPassagesIfAvailable(['x'], {
    enabled: false,
    embed: async () => {
      called = true;
      return [[1]];
    },
  });
  assert.equal(result, null);
  assert.equal(called, false);
});

test('when the server works, its vectors are returned unchanged', async () => {
  const vectors = [[0.6, 0.8]];
  const result = await embeddings.embedPassagesIfAvailable(['x'], {
    enabled: true,
    embed: async () => vectors,
  });
  assert.equal(result, vectors);
});

test('a failure that is not an outage is not hidden', async () => {
  await assert.rejects(
    embeddings.embedPassagesIfAvailable(['x'], {
      enabled: true,
      embed: async () => {
        throw new TypeError('bug in the caller');
      },
    }),
    TypeError,
  );
  assert.equal(embeddings.isEmbeddingOutage(new TypeError('x')), false);
  assert.equal(embeddings.isEmbeddingOutage(null), false);
});
