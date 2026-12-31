import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeRegExp,
  makeSnippet,
  visibleMessageText,
} from '../src/services/conversationSearch.js';

test('escapeRegExp makes every special character literal', () => {
  const tricky = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o';
  assert.ok(new RegExp(escapeRegExp(tricky)).test(tricky));
  assert.ok(!new RegExp(escapeRegExp('a.c')).test('abc'));
  // A pattern that would hang or match everything is only ever text.
  assert.ok(!new RegExp(escapeRegExp('.*')).test('anything'));
  assert.ok(new RegExp(escapeRegExp('(a+)+$')).test('see (a+)+$ here'));
  assert.equal(escapeRegExp(undefined), '');
});

test('visibleMessageText hides the text of attached files in a user message', () => {
  const typed = 'What is the total on this bill?';
  const content = `${typed}\n\n--- Attached file: bill.pdf ---\nInvoice total 4500 rupees`;
  assert.equal(visibleMessageText('user', content), typed);
  // A message that is only an attachment shows no text at all.
  assert.equal(visibleMessageText('user', '--- Attached file: bill.pdf ---\nInvoice total'), '');
  assert.equal(visibleMessageText('user', 'No attachment here.'), 'No attachment here.');
  // An answer is shown whole, even if it quotes that marker.
  const answer = 'The file said:\n\n--- Attached file: bill.pdf ---\ntotal';
  assert.equal(visibleMessageText('assistant', answer), answer);
  assert.equal(visibleMessageText('user', null), '');
});

test('makeSnippet returns one line around the first match, whatever the case', () => {
  const text = 'Hello.\n\nYou get 18 days of PAID LEAVE every year,\nplus public holidays.';
  const snippet = makeSnippet(text, 'paid leave');
  assert.ok(snippet.includes('PAID LEAVE'));
  assert.ok(!snippet.includes('\n'));
  assert.equal(makeSnippet(text, 'salary'), null);
  assert.equal(makeSnippet('', 'x y'), null);
  assert.equal(makeSnippet(text, '   '), null);
});

test('makeSnippet shortens long text and marks where it was cut', () => {
  const text = `${'start '.repeat(40)}the needle is here ${'end '.repeat(80)}`;
  const snippet = makeSnippet(text, 'needle');
  assert.ok(snippet.startsWith('…'));
  assert.ok(snippet.endsWith('…'));
  assert.ok(snippet.includes('the needle is here'));
  assert.ok(snippet.length < 190, `snippet is ${snippet.length} characters`);
  // Cut at spaces, not in the middle of a word.
  assert.match(snippet, /^…(start )+the needle/);
  assert.match(snippet, /( end)+…$/);

  const short = makeSnippet('needle at the very start', 'needle');
  assert.equal(short, 'needle at the very start');
});

test('makeSnippet reads like the rendered answer, not its Markdown source', () => {
  const text = '## Leave policy\n\nYou get **18 days** of `paid leave`.\n\n```js\nconst days = 18;\n```';
  assert.equal(makeSnippet(text, 'paid leave'), 'Leave policy You get 18 days of paid leave. const days = 18;');
  // When the query is itself made of those marks, the source text is used.
  assert.ok(makeSnippet('Use **bold** like this', '**bold**').includes('**bold**'));
});

test('makeSnippet treats the query as plain text', () => {
  assert.equal(makeSnippet('price is 4.500 today', '4.500'), 'price is 4.500 today');
  assert.equal(makeSnippet('price is 4x500 today', '4.500'), null);
  assert.ok(makeSnippet('ಕನ್ನಡದಲ್ಲಿ ಒಂದು ಸಾಲು ಇದೆ', 'ಒಂದು').includes('ಒಂದು'));
});
