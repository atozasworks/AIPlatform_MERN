import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExportFile,
  chatToMarkdown,
  chatToText,
  closeOpenFence,
  describeCitation,
  escapeRawHtml,
  exportFileName,
  exportSummary,
  formatExportDateTime,
  keepLineBreaks,
  selectExportMessages,
} from '../src/lib/exportChat.js';

const FIXED = { exportedAt: new Date('2026-12-12T08:35:00Z'), timeZone: 'UTC' };

let clock = 0;
/** A stored message, created one minute after the previous one. */
function msg(id, role, parent, extra = {}) {
  clock += 60_000;
  return {
    id,
    role,
    parentMessage: parent,
    content: `${role} ${id}`,
    status: 'complete',
    createdAt: new Date(Date.UTC(2026, 11, 1) + clock).toISOString(),
    ...extra,
  };
}

test('a straight chat is exported in order', () => {
  const all = [
    msg('u1', 'user', null, { content: 'What is the capital of Karnataka?' }),
    msg('a1', 'assistant', 'u1', { content: 'Bengaluru.' }),
    msg('u2', 'user', 'a1', { content: 'And of Kerala?' }),
    msg('a2', 'assistant', 'u2', { content: 'Thiruvananthapuram.' }),
  ];
  const { messages, privateCount } = selectExportMessages(all);
  assert.equal(privateCount, 0);
  assert.deepEqual(
    messages.map((m) => [m.role, m.text]),
    [
      ['user', 'What is the capital of Karnataka?'],
      ['assistant', 'Bengaluru.'],
      ['user', 'And of Kerala?'],
      ['assistant', 'Thiruvananthapuram.'],
    ],
  );
});

test('only one version of an edited prompt or a regenerated answer is exported', () => {
  const all = [
    msg('u1', 'user', null, { content: 'first wording' }),
    msg('a1', 'assistant', 'u1', { content: 'answer to first wording' }),
    msg('u1b', 'user', null, { content: 'second wording' }),
    msg('a1b', 'assistant', 'u1b', { content: 'older answer' }),
    msg('a1c', 'assistant', 'u1b', { content: 'regenerated answer' }),
  ];

  // Nothing picked: the newest version at each fork, as the chat shows.
  assert.deepEqual(
    selectExportMessages(all).messages.map((m) => m.text),
    ['second wording', 'regenerated answer'],
  );

  // The versions the user has on screen win.
  assert.deepEqual(
    selectExportMessages(all, { u1b: 'a1b' }).messages.map((m) => m.text),
    ['second wording', 'older answer'],
  );
  assert.deepEqual(
    selectExportMessages(all, { root: 'u1' }).messages.map((m) => m.text),
    ['first wording', 'answer to first wording'],
  );
});

test('private messages are left out and counted, and the chat continues after them', () => {
  const all = [
    msg('u1', 'user', null, { content: 'my bank PIN is 1234', isPrivate: true }),
    msg('a1', 'assistant', 'u1', { content: 'Noted.', isPrivate: true }),
    msg('u2', 'user', 'a1', { content: 'What is 2 + 2?' }),
    msg('a2', 'assistant', 'u2', { content: '4' }),
  ];
  const result = selectExportMessages(all);
  assert.equal(result.privateCount, 2);
  assert.deepEqual(result.messages.map((m) => m.text), ['What is 2 + 2?', '4']);

  for (const file of [chatToMarkdown({ title: 'T', ...result, ...FIXED }), chatToText({ title: 'T', ...result, ...FIXED })]) {
    assert.ok(!file.includes('1234'), 'private text reached the file');
    assert.ok(!file.includes('Noted.'));
    assert.match(file, /2 private messages are not included\./);
  }
});

test('failed and unfinished answers are left out, a stopped one is kept and marked', () => {
  const all = [
    msg('u1', 'user', null, { content: 'q1' }),
    msg('a1', 'assistant', 'u1', { content: 'partial', status: 'error' }),
    msg('u2', 'user', 'a1', { content: 'q2' }),
    msg('a2', 'assistant', 'u2', { content: 'half an answ', status: 'stopped' }),
    msg('u3', 'user', 'a2', { content: 'q3' }),
    msg('a3', 'assistant', 'u3', { content: 'still typing', status: 'streaming' }),
  ];
  const { messages } = selectExportMessages(all);
  // The failed answer is gone, but the questions asked after it are not lost.
  assert.deepEqual(messages.map((m) => m.text), ['q1', 'q2', 'half an answ', 'q3']);
  assert.equal(messages[2].stopped, true);

  const md = chatToMarkdown({ title: 'T', messages, ...FIXED });
  assert.match(md, /stopped before it finished/);
  assert.ok(!md.includes('partial') && !md.includes('still typing'));
});

test('attachment text meant for the model is not exported; the file is named instead', () => {
  const all = [
    msg('u1', 'user', null, {
      content:
        'What is the invoice total?\n\n--- Attached file: invoice.pdf ---\nINVOICE INV-7731 TOTAL 48,250 SECRET-BODY',
      attachments: [{ name: 'invoice.pdf', kind: 'file' }],
    }),
    msg('a1', 'assistant', 'u1', { content: 'The total is 48,250 rupees.' }),
    // A file sent with no typed question shows only the attachment.
    msg('u2', 'user', 'a1', {
      content:
        'Please use the attached document(s) to answer.\n\n--- Attached file: photo.png ---\nOCR TEXT',
      attachments: [{ name: 'photo.png', kind: 'image', thumbnail: 'data:image/jpeg;base64,AAAA' }],
    }),
  ];
  const { messages } = selectExportMessages(all);
  assert.deepEqual(messages[0], {
    role: 'user',
    text: 'What is the invoice total?',
    attachments: ['invoice.pdf'],
    createdAt: all[0].createdAt,
  });
  assert.equal(messages[2].text, '');
  assert.deepEqual(messages[2].attachments, ['photo.png']);

  const md = chatToMarkdown({ title: 'Invoice', messages, ...FIXED });
  const txt = chatToText({ title: 'Invoice', messages, ...FIXED });
  for (const file of [md, txt]) {
    assert.ok(!file.includes('SECRET-BODY') && !file.includes('OCR TEXT'));
    assert.ok(!file.includes('base64'), 'an image thumbnail reached the file');
    assert.ok(!file.includes('Please use the attached document'));
  }
  assert.match(md, /_Attached: invoice\.pdf_/);
  assert.match(txt, /\[Attached: photo\.png\]/);
});

test('system and tool messages, and odd input, never reach an export', () => {
  const all = [
    msg('s1', 'system', null, { content: 'SYSTEM PROMPT' }),
    msg('u1', 'user', null, { content: 'hello' }),
    msg('a1', 'assistant', 'u1', { content: '   ' }),
    null,
  ];
  assert.deepEqual(selectExportMessages(all).messages.map((m) => m.text), ['hello']);
  assert.deepEqual(selectExportMessages(null), { messages: [], privateCount: 0 });
  assert.deepEqual(selectExportMessages(undefined, null), { messages: [], privateCount: 0 });
});

test('the Markdown file has a title, a dated summary and one section per message', () => {
  const md = chatToMarkdown({
    title: 'Capitals',
    messages: [
      { role: 'user', text: 'Capital of Karnataka?', attachments: [] },
      { role: 'assistant', text: '**Bengaluru** is the capital.', citations: [] },
    ],
    ...FIXED,
  });
  assert.equal(
    md,
    [
      '# Capitals',
      '',
      '_Exported from AtozAS AI on 12 Dec 2026, 08:35 · 2 messages_',
      '',
      '---',
      '',
      '### You',
      '',
      'Capital of Karnataka?',
      '',
      '---',
      '',
      '### ATOZAS AI',
      '',
      '**Bengaluru** is the capital.',
      '',
    ].join('\n'),
  );
});

test('sources are listed under the answer that used them', () => {
  const citations = [
    {
      label: 'S1',
      title: 'Leave policy [2026]',
      heading: 'Paid leave',
      documentId: 'd1',
      sourceType: 'document',
    },
    {
      label: 'S2',
      title: 'Rainfall report',
      sourceUri: 'https://example.org/report (final).html',
      sourceType: 'web',
      siteName: 'Example Org',
      publishedAt: '2026-12-01T00:00:00Z',
      retrievedAt: '2026-12-12T08:30:00Z',
    },
    { label: 'S3', title: 'Bad link', sourceUri: 'javascript:alert(1)', sourceType: 'web' },
  ];
  const messages = [{ role: 'assistant', text: 'It rained [S2].', citations }];

  const md = chatToMarkdown({ title: 'T', messages, ...FIXED });
  assert.match(md, /\*\*Sources\*\*/);
  assert.match(md, /- \\\[S1\\\] Leave policy \\\[2026\\\] — Paid leave\n/);
  assert.match(
    md,
    /- \\\[S2\\\] \[Rainfall report\]\(https:\/\/example\.org\/report%20%28final%29\.html\) \(Example Org · Published 1 Dec 2026 · Retrieved 12 Dec 2026, 08:30\)/,
  );
  // An address that is not a web address is never turned into a link.
  assert.match(md, /- \\\[S3\\\] Bad link\n/);
  assert.ok(!md.includes('javascript:'));

  const txt = chatToText({ title: 'T', messages, ...FIXED });
  assert.match(txt, /Sources:\n {2}\[S1\] Leave policy \[2026\] — Paid leave\n/);
  assert.match(txt, / {2}\[S2\] Rainfall report \(Example Org · Published 1 Dec 2026 · Retrieved 12 Dec 2026, 08:30\)\n {7}https:\/\/example\.org\/report%20%28final%29\.html/);
  assert.ok(!txt.includes('javascript:'));
});

test('describeCitation shows dates only for live web sources', () => {
  const doc = describeCitation({ label: 'S1', title: 'notes.txt', retrievedAt: '2026-12-12T08:30:00Z' });
  assert.deepEqual(doc, { label: 'S1', title: 'notes.txt', heading: '', url: null, details: [] });
  assert.equal(describeCitation({}).title, 'Untitled source');
  assert.equal(describeCitation(null).title, 'Untitled source');
});

test('a code block left open by a stopped answer is closed', () => {
  assert.equal(closeOpenFence('Here:\n```js\nconst a = 1;'), 'Here:\n```js\nconst a = 1;\n```');
  assert.equal(closeOpenFence('~~~~\ncode'), '~~~~\ncode\n~~~~');
  // Already balanced, or no code at all: untouched.
  assert.equal(closeOpenFence('```\ncode\n```'), '```\ncode\n```');
  assert.equal(closeOpenFence('plain'), 'plain');
  // A shorter fence inside a longer one does not close it.
  assert.equal(closeOpenFence('````\n```\ninner'), '````\n```\ninner\n````');

  const md = chatToMarkdown({
    title: 'T',
    messages: [
      { role: 'assistant', text: '```py\nprint(1)', stopped: true, citations: [] },
      { role: 'user', text: 'next question', attachments: [] },
    ],
    ...FIXED,
  });
  assert.ok(md.indexOf('\n```\n') < md.indexOf('### You'), 'the next message would be shown as code');
});

test('HTML in a message stays text in the Markdown file, as it does on screen', () => {
  assert.equal(escapeRawHtml('Is <b>bold</b> ok?'), 'Is \\<b>bold\\</b> ok?');
  assert.equal(
    escapeRawHtml('<img src=x onerror="alert(1)"> and <!-- note --> and <?php ?>'),
    '\\<img src=x onerror="alert(1)"> and \\<!-- note --> and \\<?php ?>',
  );
  // Comparisons and arrows are not tags.
  assert.equal(escapeRawHtml('a < b, x <= y, 3 <4, <- back'), 'a < b, x <= y, 3 <4, <- back');
  // Code is shown as written, so nothing is added there.
  assert.equal(escapeRawHtml('use `<div>` or ``<a `b`>`` here'), 'use `<div>` or ``<a `b`>`` here');
  assert.equal(escapeRawHtml('```html\n<p>hi</p>\n```\n<p>out</p>'), '```html\n<p>hi</p>\n```\n\\<p>out\\</p>');
  assert.equal(escapeRawHtml(''), '');

  const md = chatToMarkdown({
    title: 'T',
    messages: [
      { role: 'user', text: "<script>alert('x')</script>", attachments: [] },
      { role: 'assistant', text: 'Shown as text: <img src=x onerror=alert(1)>', citations: [] },
    ],
    ...FIXED,
  });
  assert.ok(!/(^|[^\\])<(script|img)/.test(md), 'an unescaped tag reached the Markdown file');

  // Plain text is never interpreted, so it is left exactly as typed.
  const txt = chatToText({
    title: 'T',
    messages: [{ role: 'user', text: '<b>bold</b>', attachments: [] }],
    ...FIXED,
  });
  assert.ok(txt.includes('<b>bold</b>'));
});

test('line breaks typed by the user survive in Markdown', () => {
  assert.equal(keepLineBreaks('line one\nline two\n\nnew paragraph'), 'line one  \nline two\n\nnew paragraph');
  // Code is left exactly as typed.
  assert.equal(keepLineBreaks('see:\n```\na\nb\n```\ndone'), 'see:\n```\na\nb\n```\ndone');
  assert.equal(keepLineBreaks('single'), 'single');
  assert.equal(keepLineBreaks(''), '');
});

test('the plain-text file reads top to bottom without Markdown structure', () => {
  const txt = chatToText({
    title: 'Capitals',
    messages: [
      { role: 'user', text: 'Capital of Karnataka?', attachments: [] },
      { role: 'assistant', text: 'Bengaluru.', citations: [] },
    ],
    privateCount: 1,
    ...FIXED,
  });
  const rule = '-'.repeat(60);
  assert.equal(
    txt,
    [
      'Capitals',
      '========',
      '',
      'Exported from AtozAS AI on 12 Dec 2026, 08:35 · 2 messages',
      '1 private message is not included.',
      '',
      rule,
      '',
      'You:',
      'Capital of Karnataka?',
      '',
      rule,
      '',
      'ATOZAS AI:',
      'Bengaluru.',
      '',
    ].join('\n'),
  );
});

test('titles cannot break the layout of the file', () => {
  const md = chatToMarkdown({ title: '  Plan\n# Injected *heading*  ', messages: [], ...FIXED });
  assert.equal(md.split('\n')[0], '# Plan # Injected \\*heading\\*');
  assert.match(chatToMarkdown({ title: '', messages: [], ...FIXED }), /^# Untitled chat\n/);
  assert.match(chatToText({ title: null, messages: [], ...FIXED }), /^Untitled chat\n=+\n/);
});

test('exportSummary counts messages and mentions what was left out', () => {
  assert.deepEqual(exportSummary([], 0), { count: '0 messages', note: '' });
  assert.deepEqual(exportSummary([{}], 0), { count: '1 message', note: '' });
  assert.equal(exportSummary([{}, {}], 1).note, '1 private message is not included.');
  assert.equal(exportSummary([{}, {}], 3).note, '3 private messages are not included.');
});

test('file names are accepted by every operating system', () => {
  const day = new Date(2026, 11, 12, 9, 0);
  assert.equal(exportFileName('Trip plan', 'md', day), 'Trip plan - 2026-12-12.md');
  assert.equal(exportFileName('a/b\\c:d*e?f"g<h>i|j', 'txt', day), 'a b c d e f g h i j - 2026-12-12.txt');
  assert.equal(exportFileName('  ...notes...  ', 'md', day), 'notes - 2026-12-12.md');
  assert.equal(exportFileName('', 'md', day), 'AtozAS AI chat - 2026-12-12.md');
  assert.equal(exportFileName('???', 'md', day), 'AtozAS AI chat - 2026-12-12.md');
  assert.equal(exportFileName('CON', 'txt', day), 'AtozAS AI chat - 2026-12-12.txt');
  assert.equal(exportFileName('line\nbreak\ttab', 'md', day), 'line break tab - 2026-12-12.md');
  // Other scripts are kept.
  assert.equal(exportFileName('ಕನ್ನಡ ಟಿಪ್ಪಣಿ', 'md', day), 'ಕನ್ನಡ ಟಿಪ್ಪಣಿ - 2026-12-12.md');
  // Long titles are cut, never in the middle of a character.
  const long = exportFileName('😀'.repeat(200), 'md', day);
  assert.equal(long, `${'😀'.repeat(80)} - 2026-12-12.md`);
  // The extension cannot be used to smuggle a path.
  assert.equal(exportFileName('x', '../exe', day), 'x - 2026-12-12.exe');
  assert.equal(exportFileName('x', '', day), 'x - 2026-12-12.txt');
});

test('buildExportFile names the file and picks the right encoding for each format', () => {
  const input = {
    title: 'Capitals',
    messages: [{ role: 'user', text: 'ಕರ್ನಾಟಕದ ರಾಜಧಾನಿ?\nsecond line', attachments: [] }],
    privateCount: 0,
    exportedAt: new Date(2026, 11, 12, 9, 0),
  };

  const md = buildExportFile('markdown', input);
  assert.equal(md.name, 'Capitals - 2026-12-12.md');
  assert.match(md.mime, /^text\/markdown/);
  assert.ok(md.content.startsWith('# Capitals\n'));
  assert.ok(md.content.includes('ಕರ್ನಾಟಕದ ರಾಜಧಾನಿ?'));

  const txt = buildExportFile('text', input);
  assert.equal(txt.name, 'Capitals - 2026-12-12.txt');
  assert.match(txt.mime, /^text\/plain/);
  // Byte-order mark and Windows line endings, so Notepad shows it correctly.
  assert.ok(txt.content.startsWith('﻿Capitals\r\n'));
  assert.ok(txt.content.includes('ಕರ್ನಾಟಕದ ರಾಜಧಾನಿ?\r\nsecond line'));
  assert.ok(!/[^\r]\n/.test(txt.content), 'a bare line feed was left in the text file');

  assert.throws(() => buildExportFile('docx', input), /Unknown export format/);
});

test('dates are written out and bad dates are left blank', () => {
  assert.equal(formatExportDateTime('2026-12-12T08:35:00Z', { timeZone: 'UTC' }), '12 Dec 2026, 08:35');
  assert.equal(formatExportDateTime('not a date'), '');
  assert.equal(formatExportDateTime(null), '');
});
