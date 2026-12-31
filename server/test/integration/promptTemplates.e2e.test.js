import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of saved prompt templates: creating, listing, changing and
 * deleting them, the rules for names and text, the limit per user, and that one
 * user never reaches another user's templates.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_templates_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-templates-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';

const PATH = '/prompt-templates';

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let PromptTemplate;
let alice;
let bob;

async function call(user, method, path, body) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(user ? { Cookie: user.cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function save(user, title, content) {
  const { status, body } = await call(user, 'POST', PATH, { title, content });
  assert.equal(status, 201, JSON.stringify(body.error));
  return body.data.template;
}
async function titles(user) {
  const { status, body } = await call(user, 'GET', PATH);
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data.templates.map((t) => t.title);
}

before(async () => {
  const [{ createApp }, dbModule, redisModule, mongooseModule] = await Promise.all([
    import('../../src/app.js'),
    import('../../src/config/db.js'),
    import('../../src/config/redis.js'),
    import('mongoose'),
  ]);
  mongoose = mongooseModule.default;
  closeRedis = redisModule.closeRedis;

  await dbModule.connectDatabase();

  apiServer = http.createServer(createApp());
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${apiServer.address().port}`;

  const [{ User }, tokens, templateModule] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
    import('../../src/models/PromptTemplate.js'),
  ]);
  PromptTemplate = templateModule.PromptTemplate;

  const makeUser = async (label) => {
    const user = await User.create({
      email: `e2e-templates-${label}-${RUN_ID}@atozasai.com`,
      name: `E2E Templates ${label}`,
      emailVerified: true,
    });
    return { id: String(user._id), cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}` };
  };
  alice = await makeUser('alice');
  bob = await makeUser('bob');
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('templates need a signed-in user', async () => {
  const id = 'a'.repeat(24);
  assert.equal((await call(null, 'GET', PATH)).status, 401);
  assert.equal((await call(null, 'POST', PATH, { title: 'x', content: 'y' })).status, 401);
  assert.equal((await call(null, 'PATCH', `${PATH}/${id}`, { title: 'x' })).status, 401);
  assert.equal((await call(null, 'DELETE', `${PATH}/${id}`)).status, 401);
});

test('a new user has no saved templates', async () => {
  assert.deepEqual(await titles(alice), []);
});

test('a template is saved exactly as written and listed by name', async () => {
  const text = 'Write a status report about {project}.\n\n\tKeep it under {number of words} words. Cost: $5 {{keep}} <b>bold</b>';
  alice.report = await save(alice, '  Weekly report ', text);
  assert.match(alice.report.id, /^[a-f\d]{24}$/);
  assert.equal(alice.report.title, 'Weekly report');
  assert.equal(alice.report.content, text);

  await save(alice, 'apology email', 'Write an apology to {name}.');
  await save(alice, 'ಕನ್ನಡ ಟಿಪ್ಪಣಿ', 'Translate {ಪಠ್ಯ} into English.');
  const listed = await titles(alice);
  assert.equal(listed.length, 3);
  assert.ok(listed.indexOf('apology email') < listed.indexOf('Weekly report'));

  const { body } = await call(alice, 'GET', PATH);
  assert.equal(body.data.templates.find((t) => t.id === alice.report.id).content, text);
  // Nothing internal is sent to the browser.
  assert.deepEqual(Object.keys(body.data.templates[0]).sort(), ['content', 'createdAt', 'id', 'title', 'updatedAt']);
});

test('a name or text that cannot be saved is refused', async () => {
  const bad = [
    {},
    { title: 'No text' },
    { content: 'No name' },
    { title: '   ', content: 'x' },
    { title: 'Blank text', content: ' \n ' },
    { title: 'x'.repeat(81), content: 'x' },
    { title: 'Too long', content: 'x'.repeat(4001) },
    { title: 'Two\nlines', content: 'x' },
    { title: 'Control', content: 'a\u0000b' },
    { title: 'Not text', content: { $gt: '' } },
    { title: 'Extra', content: 'x', user: bob.id },
  ];
  for (const body of bad) {
    assert.equal((await call(alice, 'POST', PATH, body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal((await titles(alice)).length, 3);
  // The limits themselves are allowed.
  const edge = await save(alice, 'x'.repeat(80), 'y'.repeat(4000));
  assert.equal((await call(alice, 'DELETE', `${PATH}/${edge.id}`)).status, 200);
});

test('two templates of one user cannot share a name, whatever the case', async () => {
  const res = await call(alice, 'POST', PATH, { title: 'WEEKLY REPORT', content: 'x' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'TEMPLATE_TITLE_TAKEN');
  // Another user may use the same name.
  bob.report = await save(bob, 'Weekly report', 'Bob report about {team}.');
  assert.deepEqual(await titles(bob), ['Weekly report']);
});

test('the name and the text can be changed, together or one at a time', async () => {
  const at = `${PATH}/${alice.report.id}`;
  let res = await call(alice, 'PATCH', at, { content: 'New text about {project}.' });
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.data.template.title, res.body.data.template.content], ['Weekly report', 'New text about {project}.']);

  // Its own name in another case is not a clash; another template's name is.
  res = await call(alice, 'PATCH', at, { title: 'weekly REPORT' });
  assert.equal(res.body.data.template.title, 'weekly REPORT');
  res = await call(alice, 'PATCH', at, { title: 'Apology Email', content: 'must not be saved' });
  assert.equal(res.status, 409);
  const stored = await PromptTemplate.findById(alice.report.id).lean();
  assert.deepEqual([stored.title, stored.content], ['weekly REPORT', 'New text about {project}.']);

  assert.equal((await call(alice, 'PATCH', at, {})).status, 400);
  assert.equal((await call(alice, 'PATCH', at, { title: '' })).status, 400);
  assert.equal((await call(alice, 'PATCH', `${PATH}/not-an-id`, { title: 'x' })).status, 400);
});

test('one user cannot see, change or delete another user\'s template', async () => {
  const at = `${PATH}/${bob.report.id}`;
  assert.equal((await call(alice, 'PATCH', at, { title: 'Taken over' })).status, 404);
  assert.equal((await call(alice, 'DELETE', at)).status, 404);
  assert.ok(!(await call(alice, 'GET', PATH)).body.data.templates.some((t) => t.id === bob.report.id));
  assert.equal((await PromptTemplate.findById(bob.report.id).lean()).title, 'Weekly report');
});

test('a deleted template is gone', async () => {
  const at = `${PATH}/${alice.report.id}`;
  assert.equal((await call(alice, 'DELETE', at)).status, 200);
  assert.equal((await call(alice, 'DELETE', at)).status, 404);
  assert.ok(!(await titles(alice)).includes('weekly REPORT'));
  assert.equal(await PromptTemplate.countDocuments({ _id: alice.report.id }), 0);
});

test('a user can save up to 100 templates', async () => {
  const have = await PromptTemplate.countDocuments({ user: bob.id });
  await PromptTemplate.insertMany(
    Array.from({ length: 99 - have }, (_, i) => ({ user: bob.id, title: `Bulk ${i}`, content: 'x' })),
  );
  await save(bob, 'Number one hundred', 'x');
  const res = await call(bob, 'POST', PATH, { title: 'One too many', content: 'x' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'TEMPLATE_LIMIT_REACHED');
  // A full list can still be changed, and other users are not affected.
  assert.equal((await call(bob, 'PATCH', `${PATH}/${bob.report.id}`, { content: 'Changed' })).status, 200);
  await save(alice, 'Still room', 'x');
});
