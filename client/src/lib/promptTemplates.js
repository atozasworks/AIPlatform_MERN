/**
 * Prompt templates: ready-made ones that everyone sees, and the rules shared by
 * those and the user's own (which are stored on the server).
 *
 * A template may hold blanks written as `{topic}`. They are asked for when the
 * template is used, and the finished text is put in the message box, where the
 * user can still change it before sending.
 */

export const MAX_TEMPLATE_TITLE_LENGTH = 80;
export const MAX_TEMPLATE_CONTENT_LENGTH = 4000;

/** The ready-made templates, in the order they are shown. */
export const READY_TEMPLATES = [
  {
    id: 'ready-email',
    category: 'Writing',
    title: 'Write an email',
    content:
      'Write a {tone} email to {recipient} about {subject}.\n\nPoints to include:\n{key points}\n\nKeep it clear and concise, and suggest a subject line.',
  },
  {
    id: 'ready-improve',
    category: 'Writing',
    title: 'Improve my writing',
    content:
      'Correct the grammar and spelling of the text below and make it easier to read. Keep my meaning and tone. Then list the main changes you made.\n\nText:\n{text}',
  },
  {
    id: 'ready-post',
    category: 'Writing',
    title: 'Social media post',
    content:
      'Write three versions of a {platform} post about {topic} for {audience}. Keep each one short and end with a clear call to action.',
  },
  {
    id: 'ready-summary',
    category: 'Learning',
    title: 'Summarize text',
    content:
      'Summarize the text below in {number of points} bullet points, then give the main message in one sentence.\n\nText:\n{text}',
  },
  {
    id: 'ready-explain',
    category: 'Learning',
    title: 'Explain simply',
    content:
      'Explain {topic} in simple words to someone who is new to it. Use an everyday example, and finish with the three most important things to remember.',
  },
  {
    id: 'ready-translate',
    category: 'Learning',
    title: 'Translate into English',
    content:
      'Translate the text below into natural English. Keep names and numbers as they are, and point out anything that does not translate directly.\n\nText:\n{text}',
  },
  {
    id: 'ready-quiz',
    category: 'Learning',
    title: 'Make a practice quiz',
    content:
      'Make a quiz of {number of questions} multiple-choice questions about {topic}, at a {difficulty} level. Put all the answers, with a short reason for each, at the end.',
  },
  {
    id: 'ready-meeting',
    category: 'Work',
    title: 'Meeting notes to actions',
    content:
      'Turn these meeting notes into three lists: decisions made, action items (who does what, by when), and open questions. If an owner or a date is missing, say so instead of guessing.\n\nNotes:\n{notes}',
  },
  {
    id: 'ready-compare',
    category: 'Work',
    title: 'Compare options',
    content:
      'Compare {option A} and {option B} for {purpose}. Use a table with cost, benefits, drawbacks and risks, then recommend one and explain why.',
  },
  {
    id: 'ready-plan',
    category: 'Work',
    title: 'Plan a project',
    content:
      'Make a step-by-step plan to {goal} within {time available}. For each step give the task, how long it takes and what it depends on. List the main risks at the end.',
  },
  {
    id: 'ready-code-explain',
    category: 'Coding',
    title: 'Explain code',
    content:
      'Explain what this code does, step by step, and point out any bugs or risky parts.\n\nCode:\n{code}',
  },
  {
    id: 'ready-code-fix',
    category: 'Coding',
    title: 'Fix an error',
    content:
      'Help me fix an error in my {language} code. Explain the cause first, then show the corrected code.\n\nError message:\n{error message}\n\nCode:\n{code}',
  },
];

/**
 * A blank is `{` + a name that starts with a letter (of any script) + `}`.
 * `${name}` and `{{name}}` are left alone: they are code or other template
 * languages, as is anything with punctuation inside the braces.
 */
const BLANK = /([$\{])?\{\s*(\p{L}[\p{L}\p{M}\p{N} _-]{0,39})\}/gu;

const blankKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The blanks of a template, in order: `[{ key, label }]`, each name once. */
export function findBlanks(content) {
  const found = new Map();
  for (const [, escaped, name] of String(content || '').matchAll(BLANK)) {
    const key = blankKey(name);
    if (!escaped && !found.has(key)) found.set(key, name.trim().replace(/\s+/g, ' '));
  }
  return [...found].map(([key, label]) => ({ key, label }));
}

/**
 * The template with its blanks filled in. `values` is keyed by blank key. A
 * blank left empty stays visible as `{name}`; what the user typed is inserted
 * as it is, even if it contains braces or `$`.
 */
export function fillTemplate(content, values = {}) {
  return String(content || '').replace(BLANK, (whole, escaped, name) => {
    if (escaped) return whole;
    const key = blankKey(name);
    const value = Object.hasOwn(values, key) ? String(values[key] ?? '').trim() : '';
    return value || whole;
  });
}

/** Where the first unfilled blank is, as `[start, end]`, or null. */
export function firstBlankRange(text) {
  for (const match of String(text || '').matchAll(BLANK)) {
    if (!match[1]) return [match.index, match.index + match[0].length];
  }
  return null;
}

/** Blanks that usually hold a passage rather than a few words. */
export function isLongBlank(label) {
  return /\b(text|code|notes|points|message|content|email|article|paragraph|description|details|error|data)\b/i.test(
    String(label || ''),
  );
}

/** Puts a template in the message box without losing what is already there. */
export function insertIntoDraft(draft, text) {
  const before = String(draft || '').trimEnd();
  return before ? `${before}\n\n${text}` : text;
}

/** Templates whose name, text or category contains every typed word. */
export function filterTemplates(templates, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return templates;
  return templates.filter((t) => {
    const haystack = `${t.title} ${t.category || ''} ${t.content}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/** The ready-made templates under their headings: `[{ category, items }]`. */
export function groupByCategory(templates) {
  const groups = new Map();
  for (const t of templates) {
    if (!groups.has(t.category)) groups.set(t.category, []);
    groups.get(t.category).push(t);
  }
  return [...groups].map(([category, items]) => ({ category, items }));
}

/** What is wrong with a template being saved: `{ title, content }`, '' = fine. */
export function templateProblems({ title, content }, templates = [], exceptId = null) {
  const name = String(title || '').trim();
  const text = String(content || '').trim();
  const problems = { title: '', content: '' };

  if (!name) problems.title = 'Enter a name for the template.';
  else if (name.length > MAX_TEMPLATE_TITLE_LENGTH) {
    problems.title = `Use at most ${MAX_TEMPLATE_TITLE_LENGTH} characters.`;
  } else if (
    templates.some((t) => t.id !== exceptId && t.title.trim().toLowerCase() === name.toLowerCase())
  ) {
    problems.title = 'You already have a template with this name.';
  }

  if (!text) problems.content = 'Enter the text of the template.';
  else if (text.length > MAX_TEMPLATE_CONTENT_LENGTH) {
    problems.content = `Use at most ${MAX_TEMPLATE_CONTENT_LENGTH} characters.`;
  }
  return problems;
}
