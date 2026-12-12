import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Retrieval runs before the model sees the prompt, so its latency is time to
 * first token. These tests pin the ordering that keeps it short, and the
 * fallbacks that must not change while doing so:
 *
 *  - the live web tier starts at once, not after the local tier has finished
 *  - the dense and keyword halves run at the same time
 *  - an account with no documents never pays for a query embedding
 *  - an embedding failure still degrades to keyword-only search
 *
 * Collaborators are injected through `createRetriever`, so no MongoDB, Redis or
 * embedding server is needed.
 */

// env.js snapshots process.env at import time, so set the switches first.
process.env.RAG_ENABLED = 'true';
process.env.WEB_RETRIEVAL_ENABLED = 'true';
process.env.SEARXNG_BASE_URL = process.env.SEARXNG_BASE_URL || 'http://127.0.0.1:8888';

const { createRetriever } = await import('../src/services/rag/retriever.js');

const scope = { userId: 'user-1', organizationId: null };
const noopMetrics = { observe: async () => {}, increment: async () => {} };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every queued microtask and I/O callback run. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

function chunk(id) {
  return {
    _id: id,
    document: 'doc-1',
    chunkIndex: 0,
    text: `text of ${id}`,
    heading: '',
    documentTitle: 'Uploaded notes',
    sourceUri: null,
    sourceType: 'user-upload',
  };
}

function webSource(title) {
  return {
    label: 'S1',
    chunkId: null,
    documentId: null,
    title,
    documentTitle: title,
    heading: '',
    sourceUri: 'https://example.com/page',
    sourceType: 'web',
    chunkIndex: 0,
    chunkText: 'live text',
    siteName: 'example.com',
    publishedAt: null,
    retrievedAt: new Date().toISOString(),
    score: 0.5,
    denseScore: 0.5,
    keywordScore: 0,
  };
}

const webResult = (sources) => ({
  sources,
  attempted: true,
  reason: sources.length ? 'ok' : 'no_results',
  verdict: { reason: 'temporal_cue', confidence: 0.9 },
});

const loadChunks = async (ids) => new Map(ids.map((id) => [id, chunk(id)]));

test('the web tier and keyword search start while the query embedding is still running', async () => {
  const events = [];
  const embedding = deferred();

  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => true,
    embedQuery: async () => {
      events.push('embed:start');
      await embedding.promise;
      events.push('embed:end');
      return [1, 0];
    },
    searchDense: async () => [{ id: 'c1', score: 0.9 }],
    searchKeyword: async () => {
      events.push('keyword:start');
      return [];
    },
    loadChunks,
    retrieveFromWeb: async () => {
      events.push('web:start');
      return webResult([webSource('Live page')]);
    },
  });

  const pending = retrieve({ query: 'latest node release', scope, allowWeb: true });
  await flush();

  assert.ok(events.includes('web:start'), 'web search must not wait for the local tier');
  assert.ok(events.includes('keyword:start'), 'keyword search must not wait for the embedding');
  assert.ok(!events.includes('embed:end'), 'embedding is still in flight at this point');

  embedding.resolve();
  const result = await pending;

  // Local sources still come first, and labels are one contiguous sequence.
  assert.deepEqual(
    result.sources.map((s) => [s.label, s.sourceType]),
    [
      ['S1', 'user-upload'],
      ['S2', 'web'],
    ],
  );
  assert.equal(result.degraded, false);
});

test('an account with no documents skips the embedding and the keyword query', async () => {
  let embedCalls = 0;
  let keywordCalls = 0;

  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => false,
    embedQuery: async () => {
      embedCalls += 1;
      return [1, 0];
    },
    searchDense: async () => [],
    searchKeyword: async () => {
      keywordCalls += 1;
      return [];
    },
    loadChunks,
    retrieveFromWeb: async () => webResult([webSource('Live page')]),
  });

  const withWeb = await retrieve({ query: 'latest node release', scope, allowWeb: true });
  assert.equal(embedCalls, 0);
  assert.equal(keywordCalls, 0);
  assert.equal(withWeb.reason, 'web_only');
  assert.equal(withWeb.degraded, false);
  assert.deepEqual(withWeb.sources.map((s) => s.label), ['S1']);

  // Same result shape the full search produced for an empty corpus.
  const withoutWeb = await retrieve({ query: 'explain closures in javascript', scope });
  assert.deepEqual(withoutWeb.sources, []);
  assert.equal(withoutWeb.reason, 'no_match');
  assert.equal(withoutWeb.degraded, false);
});

test('a failed visibility check searches anyway instead of hiding documents', async () => {
  let embedCalls = 0;

  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => {
      throw new Error('mongo blip');
    },
    embedQuery: async () => {
      embedCalls += 1;
      return [1, 0];
    },
    searchDense: async () => [{ id: 'c1', score: 0.8 }],
    searchKeyword: async () => [],
    loadChunks,
    retrieveFromWeb: async () => webResult([]),
  });

  const result = await retrieve({ query: 'what did my notes say about budgets', scope });
  assert.equal(embedCalls, 1);
  assert.deepEqual(result.sources.map((s) => s.chunkId), ['c1']);
});

test('an embedding timeout degrades to keyword-only search, as an outage always did', async () => {
  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => true,
    embedQuery: async () => {
      throw Object.assign(new Error('Embedding service timed out'), { code: 'EMBEDDING_TIMEOUT' });
    },
    searchDense: async () => {
      throw new Error('must not be called without a vector');
    },
    searchKeyword: async () => [{ id: 'c2', score: 1 }],
    loadChunks,
    retrieveFromWeb: async () => webResult([]),
  });

  const result = await retrieve({ query: 'invoice number INV-2041', scope });
  assert.equal(result.degraded, true);
  assert.equal(result.reason, 'embedding_unavailable');
  assert.deepEqual(result.sources.map((s) => s.chunkId), ['c2']);
});

test('a keyword search failure still rejects, as before', async () => {
  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => true,
    embedQuery: async () => [1, 0],
    searchDense: async () => [],
    searchKeyword: async () => {
      throw new Error('text index missing');
    },
    loadChunks,
    retrieveFromWeb: async () => webResult([webSource('Live page')]),
  });

  await assert.rejects(
    retrieve({ query: 'latest node release', scope, allowWeb: true }),
    /text index missing/,
  );
});

test('the web tier does not run unless the caller allows it', async () => {
  let webCalls = 0;

  const retrieve = createRetriever({
    ...noopMetrics,
    hasVisibleChunks: async () => false,
    embedQuery: async () => [1, 0],
    searchDense: async () => [],
    searchKeyword: async () => [],
    loadChunks,
    retrieveFromWeb: async () => {
      webCalls += 1;
      return webResult([webSource('Live page')]);
    },
  });

  await retrieve({ query: 'latest node release', scope, allowWeb: false });
  assert.equal(webCalls, 0);
});
