import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TEMPLATE_CONTENT_LENGTH,
  MAX_TEMPLATE_TITLE_LENGTH,
  READY_TEMPLATES,
  fillTemplate,
  filterTemplates,
  findBlanks,
  firstBlankRange,
  groupByCategory,
  insertIntoDraft,
  isLongBlank,
  templateProblems,
} from '../src/lib/promptTemplates.js';

const labels = (text) => findBlanks(text).map((b) => b.label);

test('every ready-made template is complete and can be filled', () => {
  assert.equal(READY_TEMPLATES.length, 12);
  assert.equal(new Set(READY_TEMPLATES.map((t) => t.id)).size, 12);
  assert.equal(new Set(READY_TEMPLATES.map((t) => t.title)).size, 12);
  for (const t of READY_TEMPLATES) {
    assert.deepEqual(templateProblems(t), { title: '', content: '' }, t.id);
    assert.ok(t.category, t.id);
    const blanks = findBlanks(t.content);
    assert.ok(blanks.length >= 1 && blanks.length <= 4, t.id);
    const filled = fillTemplate(t.content, Object.fromEntries(blanks.map((b) => [b.key, 'X'])));
    assert.equal(firstBlankRange(filled), null, t.id);
    assert.doesNotMatch(filled, /[{}]/, t.id);
  }
});

test('blanks are found in order, each name once whatever its case or spacing', () => {
  assert.deepEqual(labels('Write to {name} about {key points}. Dear {Name}, {key  points}'), ['name', 'key points']);
  assert.deepEqual(labels('{ topic } and {topic }'), ['topic']);
  assert.deepEqual(labels('{ವಿಷಯ} ಬಗ್ಗೆ {विषय}'), ['ವಿಷಯ', 'विषय']);
  assert.deepEqual(labels('no blanks'), []);
  assert.deepEqual(labels(null), []);
});

test('braces that are code or another template language are not blanks', () => {
  for (const text of [
    'const a = { b: 1 };',
    'function f() { return x; }',
    '`Hello ${name}`',
    'Dear {{name}},',
    '{}',
    '{ }',
    '{1}',
    '{a\nb}',
    `{${'x'.repeat(41)}}`,
  ]) {
    assert.deepEqual(findBlanks(text), [], text);
    assert.equal(fillTemplate(text, { name: 'Ravi', b: 'no' }), text);
    assert.equal(firstBlankRange(text), null, text);
  }
});

test('filling puts the typed text in every place the blank appears', () => {
  assert.equal(
    fillTemplate('Dear {name}, about {topic}. Thanks {Name}!', { name: ' Ravi ', topic: 'leave' }),
    'Dear Ravi, about leave. Thanks Ravi!',
  );
});

test('a blank left empty stays visible', () => {
  const text = fillTemplate('To {name} about {topic}', { name: 'Ravi', topic: '   ' });
  assert.equal(text, 'To Ravi about {topic}');
  const [start, end] = firstBlankRange(text);
  assert.equal(text.slice(start, end), '{topic}');
  // A blank named like a built-in object property is still just a blank.
  assert.equal(fillTemplate('{constructor}', {}), '{constructor}');
});

test('typed text is inserted literally', () => {
  const tricky = "$& $1 $' {topic} \\n <b>";
  assert.equal(fillTemplate('A {text} B {topic}', { text: tricky, topic: 'T' }), `A ${tricky} B T`);
});

test('a template is added after what is already typed', () => {
  assert.equal(insertIntoDraft('', 'New'), 'New');
  assert.equal(insertIntoDraft('  \n', 'New'), 'New');
  assert.equal(insertIntoDraft('My draft \n', 'New'), 'My draft\n\nNew');
});

test('passages get a large box, short answers a small one', () => {
  for (const l of ['text', 'key points', 'error message', 'Code']) assert.equal(isLongBlank(l), true, l);
  for (const l of ['tone', 'topic', 'recipient', 'context window', 'number of words']) assert.equal(isLongBlank(l), false, l);
});

test('search looks at the name, category and text, and needs every word', () => {
  const ids = (q) => filterTemplates(READY_TEMPLATES, q).map((t) => t.id);
  assert.equal(ids('').length, 12);
  assert.deepEqual(ids('coding'), ['ready-code-explain', 'ready-code-fix']);
  assert.deepEqual(ids('  EMAIL subject '), ['ready-email']);
  assert.deepEqual(ids('email zebra'), []);
  // The user's own templates have no category.
  assert.equal(filterTemplates([{ id: 'm', title: 'Mine', content: 'x' }], 'undefined').length, 0);
});

test('ready-made templates are grouped in their own order', () => {
  const groups = groupByCategory(READY_TEMPLATES);
  assert.deepEqual(groups.map((g) => [g.category, g.items.length]), [['Writing', 3], ['Learning', 4], ['Work', 3], ['Coding', 2]]);
});

test('templateProblems explains what is wrong', () => {
  const mine = [{ id: 't1', title: 'Weekly report' }];
  const ok = { title: 'New', content: 'Text' };
  assert.deepEqual(templateProblems(ok, mine), { title: '', content: '' });
  assert.match(templateProblems({ title: ' ', content: ' ' }, mine).title, /Enter a name/);
  assert.match(templateProblems({ title: ' ', content: ' ' }, mine).content, /Enter the text/);
  assert.match(templateProblems({ ...ok, title: ' weekly REPORT ' }, mine).title, /already have/);
  assert.equal(templateProblems({ ...ok, title: 'WEEKLY report' }, mine, 't1').title, '');
  assert.match(templateProblems({ ...ok, title: 'x'.repeat(MAX_TEMPLATE_TITLE_LENGTH + 1) }).title, /at most 80/);
  assert.match(templateProblems({ ...ok, content: 'x'.repeat(MAX_TEMPLATE_CONTENT_LENGTH + 1) }).content, /at most 4000/);
});
