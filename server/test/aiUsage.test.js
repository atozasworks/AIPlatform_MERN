import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeGroups, speedSummary, usageRange } from '../src/services/admin/aiUsage.js';

test('the range covers whole days in the viewer\'s time zone, today included', () => {
  // 20:00 UTC on the 15th is already 01:30 on the 16th in India.
  const now = Date.parse('2026-12-15T20:00:00Z');
  const india = usageRange(7, 330, now);
  assert.deepEqual(india.dates, ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']);
  assert.equal(india.from.toISOString(), '2026-12-09T18:30:00.000Z');
  assert.equal(india.to.getTime(), now);
  assert.equal(india.timezone, '+05:30');

  const utc = usageRange(7, 0, now);
  assert.equal(utc.dates.at(-1), '2026-12-15');
  assert.equal(utc.timezone, '+00:00');

  const newYork = usageRange(30, -300, now);
  assert.equal(newYork.dates.length, 30);
  assert.equal(newYork.from.toISOString(), '2026-11-16T05:00:00.000Z');
  assert.equal(newYork.timezone, '-05:00');
});

test('speed is summarised by median and 95th percentile', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.deepEqual(speedSummary(values), { count: 100, p50: 50, p95: 95 });
  assert.deepEqual(speedSummary([7]), { count: 1, p50: 7, p95: 7 });
  // An answer with no first token is left out rather than counted as 0 ms.
  assert.deepEqual(speedSummary([null, 10, undefined, 20]), { count: 2, p50: 10, p95: 20 });
  assert.deepEqual(speedSummary([]), { count: 0, p50: null, p95: null });
});

test('answers and ratings are joined, most used first', () => {
  const rows = mergeGroups(
    [{ _id: 'fast', answers: 2 }, { _id: 'balanced', answers: 9 }],
    [
      { _id: 'fast', likes: 1, dislikes: 0 },
      { _id: 'fast', likes: 0, dislikes: 3 },
      { _id: null, likes: 4, dislikes: 1 },
    ],
  );
  assert.deepEqual(rows, [
    { id: 'balanced', answers: 9, likes: 0, dislikes: 0 },
    { id: 'fast', answers: 2, likes: 1, dislikes: 3 },
    { id: 'unknown', answers: 0, likes: 4, dislikes: 1 },
  ]);
});
