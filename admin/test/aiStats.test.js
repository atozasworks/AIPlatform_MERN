import test from 'node:test';
import assert from 'node:assert/strict';
import {
  axisTicks,
  formatCount,
  formatDay,
  formatDuration,
  formatPercent,
  labelEvery,
  modeLabel,
  successRate,
} from '../src/lib/aiStats.js';

test('counts are written in full until they get long', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(1284), '1,284');
  assert.equal(formatCount(12_900), '12.9K');
  assert.equal(formatCount(4_200_000), '4.2M');
  assert.equal(formatCount(undefined), '0');
});

test('durations use the unit that reads best', () => {
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(0), '0 ms');
  assert.equal(formatDuration(350), '350 ms');
  assert.equal(formatDuration(4200), '4.2 s');
  assert.equal(formatDuration(9990), '10 s');
  assert.equal(formatDuration(59_700), '1 min 0 s');
  assert.equal(formatDuration(80_000), '1 min 20 s');
});

test('a percentage never rounds a problem away', () => {
  assert.equal(formatPercent(0, 0), '—');
  assert.equal(formatPercent(0, 10), '0%');
  assert.equal(formatPercent(1, 3), '33%');
  assert.equal(formatPercent(999, 1000), '99.9%');
  assert.equal(formatPercent(9999, 10_000), '99.9%');
  assert.equal(formatPercent(1, 1000), '<1%');
  assert.equal(formatPercent(5, 5), '100%');
});

test('answers a user stopped do not count against the success rate', () => {
  assert.equal(successRate({ completed: 9, failed: 1, timedOut: 0, cancelled: 50 }), '90%');
  assert.equal(successRate({ completed: 0, failed: 0, timedOut: 0, cancelled: 3 }), '—');
});

test('the axis has a few round, whole numbers and covers the highest day', () => {
  assert.deepEqual(axisTicks(0), [0, 1]);
  assert.deepEqual(axisTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(axisTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(axisTicks(100), [0, 25, 50, 75, 100]);
  for (let max = 0; max < 3000; max += 1) {
    const ticks = axisTicks(max);
    assert.ok(ticks.at(-1) >= max && ticks.length <= 6 && ticks.every(Number.isInteger), String(max));
  }
});

test('days keep their date and their labels have room', () => {
  assert.equal(formatDay('2026-12-16'), '16 Dec');
  assert.equal(labelEvery(7), 1);
  assert.equal(labelEvery(30), 5);
  assert.equal(labelEvery(90), 13);
});

test('a mode added later is shown by its id', () => {
  assert.equal(modeLabel('rag-grounded'), 'My documents');
  assert.equal(modeLabel('brand-new'), 'brand-new');
  assert.equal(modeLabel('constructor'), 'constructor');
});
