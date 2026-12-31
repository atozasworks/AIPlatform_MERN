import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * The live web tier has one wall-clock budget (WEB_TOTAL_BUDGET_MS) for search
 * plus page fetches. Aborting the budget signal cancels HTTP requests, but not a
 * DNS lookup or a cache read in front of them. These tests pin the guarantee
 * that the fetch phase ends when the budget does, keeping the pages that
 * already arrived.
 */

process.env.WEB_RETRIEVAL_ENABLED = 'true';
process.env.SEARXNG_BASE_URL = process.env.SEARXNG_BASE_URL || 'http://127.0.0.1:8888';

const { fetchPages } = await import('../src/services/web/webRetriever.js');

function page(url, extra = {}) {
  return {
    url,
    title: `Title of ${url}`,
    text: 'Readable article text. '.repeat(20),
    siteName: '',
    publishedAt: null,
    retrievedAt: new Date(),
    ...extra,
  };
}

/**
 * A budget signal backed by a ref'd timer. `AbortSignal.timeout` does not hold
 * the event loop open, and in a bare test process nothing else does, so Node
 * would exit before it fired. In the worker, Redis and HTTP handles keep the
 * loop alive.
 */
function budget(ms) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

const hits = [
  { url: 'https://fast.example/a', title: 'Fast hit', engine: 'duckduckgo', publishedAt: null },
  { url: 'https://slow.example/b', title: 'Slow hit', engine: 'brave', publishedAt: null },
];

test('the fetch phase ends at the budget and keeps the pages that finished', async () => {
  // The slow page never settles, like a resolver that does not answer.
  const fetcher = async (url) => (url.includes('fast') ? page(url) : new Promise(() => {}));

  const startedAt = Date.now();
  const pages = await fetchPages(hits, budget(100), fetcher);

  assert.ok(Date.now() - startedAt < 2000, 'must not wait on the unresponsive page');
  assert.deepEqual(pages.map((p) => p.url), ['https://fast.example/a']);
});

test('nothing is fetched once the signal has already fired', async () => {
  const controller = new AbortController();
  controller.abort();

  let calls = 0;
  const pages = await fetchPages(hits, controller.signal, async (url) => {
    calls += 1;
    return page(url);
  });

  assert.equal(calls, 0);
  assert.deepEqual(pages, []);
});

test('pages keep search metadata, and a missing page date falls back to the engine date', async () => {
  const engineDate = new Date('2026-11-01T00:00:00Z');
  const pageDate = new Date('2026-11-20T00:00:00Z');
  const dated = [
    { url: 'https://a.example/1', title: 'Search title A', engine: 'bing news', publishedAt: engineDate },
    { url: 'https://b.example/2', title: 'Search title B', engine: 'brave', publishedAt: engineDate },
  ];

  const pages = await fetchPages(dated, new AbortController().signal, async (url) =>
    url.includes('b.example') ? page(url, { publishedAt: pageDate }) : page(url),
  );

  assert.equal(pages.length, 2);
  assert.equal(pages[0].publishedAt, engineDate);
  assert.equal(pages[0].searchTitle, 'Search title A');
  assert.equal(pages[0].engine, 'bing news');
  assert.equal(pages[1].publishedAt, pageDate, "the page's own date wins when present");
});

test('unreadable pages and fetch errors are dropped without failing the batch', async () => {
  const pages = await fetchPages(
    [
      { url: 'https://ok.example/1', title: 'ok' },
      { url: 'https://empty.example/2', title: 'empty' },
      { url: 'https://broken.example/3', title: 'broken' },
    ],
    new AbortController().signal,
    async (url) => {
      if (url.includes('empty')) return null;
      if (url.includes('broken')) throw new Error('socket hang up');
      return page(url);
    },
  );

  assert.deepEqual(pages.map((p) => p.url), ['https://ok.example/1']);
});
