import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTED_UPLOAD_TYPES,
  MAX_UPLOAD_BYTES,
  describeUsage,
  documentKind,
  documentStatus,
  extensionOf,
  filterDocuments,
  formatBytes,
  formatDocumentDate,
  uploadProblem,
} from '../src/lib/documents.js';

test('extensionOf reads the last extension and ignores names without one', () => {
  assert.equal(extensionOf('Report.PDF'), 'pdf');
  assert.equal(extensionOf('archive.tar.gz'), 'gz');
  assert.equal(extensionOf('notes'), '');
  assert.equal(extensionOf('.env'), '');
  assert.equal(extensionOf('trailing.'), '');
  assert.equal(extensionOf('Flat agreement v1.2 final'), '');
  assert.equal(extensionOf(undefined), '');
});

test('documentKind gives a plain label', () => {
  assert.equal(documentKind('invoice.pdf'), 'PDF');
  assert.equal(documentKind('letter.docx'), 'Word');
  assert.equal(documentKind('marks.xlsx'), 'Spreadsheet');
  assert.equal(documentKind('data.csv'), 'Spreadsheet');
  assert.equal(documentKind('scan.JPG'), 'Image');
  assert.equal(documentKind('notes.md'), 'Text');
  assert.equal(documentKind('app.py'), 'PY');
  assert.equal(documentKind('Jayanagar flat agreement'), 'Document');
  assert.equal(documentKind(''), 'Document');
});

test('formatBytes picks a readable unit', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes('abc'), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2 MB');
  assert.equal(formatBytes(1.25 * 1024 * 1024), '1.3 MB');
});

test('documentStatus tells usable, in-progress and failed documents apart', () => {
  assert.deepEqual(
    [documentStatus({ status: 'ready', embedded: true }).tone, documentStatus({ status: 'ready', embedded: true }).label],
    ['ok', 'Ready'],
  );

  const keywordOnly = documentStatus({ status: 'ready', embedded: false });
  assert.equal(keywordOnly.tone, 'ok', 'a keyword-only document is usable, not a warning');
  assert.equal(keywordOnly.label, 'Ready');
  assert.match(keywordOnly.hint, /matching words/);

  assert.equal(documentStatus({ status: 'indexing' }).tone, 'busy');
  assert.equal(documentStatus({ status: 'pending' }).tone, 'busy');

  const failed = documentStatus({ status: 'failed', error: 'Could not store this file.' });
  assert.equal(failed.tone, 'failed');
  assert.equal(failed.hint, 'Could not store this file.');
  assert.match(documentStatus({ status: 'failed' }).hint, /upload it again/);

  // A list item from an older server has no `embedded` field.
  assert.equal(documentStatus({ status: 'ready' }).tone, 'ok');
});

test('filterDocuments matches names without regard to case', () => {
  const docs = [{ title: 'Rent Agreement.pdf' }, { title: 'syllabus.txt' }, { title: null }];
  assert.equal(filterDocuments(docs, '').length, 3);
  assert.equal(filterDocuments(docs, '   ').length, 3);
  assert.deepEqual(filterDocuments(docs, 'AGREE').map((d) => d.title), ['Rent Agreement.pdf']);
  assert.deepEqual(filterDocuments(docs, 'zzz'), []);
  assert.deepEqual(filterDocuments(null, 'a'), []);
});

test('describeUsage reports how full the library is', () => {
  assert.deepEqual(describeUsage({ used: 0, limit: 200 }), {
    used: 0,
    limit: 200,
    percent: 0,
    full: false,
    nearlyFull: false,
  });
  assert.equal(describeUsage({ used: 50, limit: 200 }).percent, 25);
  assert.equal(describeUsage({ used: 180, limit: 200 }).nearlyFull, true);
  assert.equal(describeUsage({ used: 179, limit: 200 }).nearlyFull, false);

  const full = describeUsage({ used: 205, limit: 200 });
  assert.equal(full.full, true);
  assert.equal(full.percent, 100, 'the bar never overflows');

  // Until the server has answered there is nothing to show, and nothing is "full".
  assert.deepEqual(describeUsage(null), { used: 0, limit: 0, percent: 0, full: false, nearlyFull: false });
});

test('formatDocumentDate is empty for missing or invalid dates', () => {
  assert.equal(formatDocumentDate(null), '');
  assert.equal(formatDocumentDate('not a date'), '');
  assert.equal(formatDocumentDate('2026-12-12T08:30:00Z', 'en-GB'), '12 Dec 2026');
});

test('uploadProblem stops empty and oversized files before they are sent', () => {
  assert.equal(uploadProblem(null), 'Choose a file to upload.');
  assert.match(uploadProblem({ name: 'empty.txt', size: 0 }), /empty/);
  assert.match(uploadProblem({ name: 'big.pdf', size: MAX_UPLOAD_BYTES + 1 }), /"big\.pdf" exceeds the 2 MB upload limit/);
  assert.equal(uploadProblem({ name: 'ok.pdf', size: MAX_UPLOAD_BYTES }), null);
  assert.equal(uploadProblem({ name: 'ok.txt', size: 10 }), null);
});

test('the picker list covers the formats the page promises', () => {
  const types = ACCEPTED_UPLOAD_TYPES.split(',');
  for (const ext of ['.pdf', '.docx', '.xlsx', '.txt', '.png', '.jpg']) {
    assert.ok(types.includes(ext), `${ext} is missing from the picker`);
  }
});
