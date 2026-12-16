import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of the admin panel's AI figures: who may read them, that they
 * add up, that older records without the newer fields are handled, and that
 * nobody's text or identity is part of the answer.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_adminai_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-adminai-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';

const DAY_MS = 24 * 60 * 60 * 1000;
const PATH = '/admin/ai/usage';
const SECRET_TEXT = 'a private question nobody else may see';

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let closeQueue;
let UsageEvent;
let Message;
let admin;
let member;

async function call(user, method, path) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: user ? { Cookie: user.cookie } : {},
  });
  return { status: res.status, body: await res.json() };
}
async function usage(query = '') {
  const { status, body } = await call(admin, 'GET', `${PATH}${query}`);
  assert.equal(status, 200, JSON.stringify(body.error));
  return body.data;
}

before(async () => {
  const [{ createApp }, dbModule, redisModule, queueModule, mongooseModule] = await Promise.all([
    import('../../src/app.js'),
    import('../../src/config/db.js'),
    import('../../src/config/redis.js'),
    import('../../src/services/queue/llmQueue.js'),
    import('mongoose'),
  ]);
  mongoose = mongooseModule.default;
  closeRedis = redisModule.closeRedis;
  closeQueue = queueModule.closeQueue;

  await dbModule.connectDatabase();

  apiServer = http.createServer(createApp());
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${apiServer.address().port}`;

  const [{ User }, tokens, usageModule, messageModule] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
    import('../../src/models/UsageEvent.js'),
    import('../../src/models/Message.js'),
  ]);
  UsageEvent = usageModule.UsageEvent;
  Message = messageModule.Message;

  const makeUser = async (label, roles) => {
    const user = await User.create({
      email: `e2e-adminai-${label}-${RUN_ID}@atozasai.com`,
      name: `E2E ${label}`,
      emailVerified: true,
      roles,
    });
    return { id: user._id, cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}` };
  };
  admin = await makeUser('admin', ['user', 'admin']);
  member = await makeUser('member', ['user']);
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await closeQueue?.().catch(() => {});
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('only an administrator can read the figures or touch the queue', async () => {
  for (const [method, path] of [
    ['GET', PATH],
    ['GET', '/admin/ai/status'],
    ['POST', '/admin/ai/queue/pause'],
    ['POST', '/admin/ai/queue/resume'],
  ]) {
    assert.equal((await call(null, method, path)).status, 401, `${method} ${path} signed out`);
    assert.equal((await call(member, method, path)).status, 403, `${method} ${path} as a user`);
  }
});

test('with nothing recorded every figure is zero and every day is listed', async () => {
  const data = await usage();
  assert.equal(data.range.days, 7);
  assert.equal(data.daily.length, 7);
  assert.ok(data.daily.every((d) => d.accountAnswers === 0 && d.users === 0));
  assert.deepEqual(data.totals, { accountAnswers: 0, guestAnswers: 0, users: 0, tokens: 0, likes: 0, dislikes: 0 });
  assert.equal(data.outcomes.since, null);
  assert.equal(data.speed.totalMs.p50, null);
  assert.deepEqual(data.modes, []);
});

test('answers, users, outcomes, speed and ratings add up', async () => {
  const now = Date.now();
  const event = (over) => ({
    jobId: crypto.randomUUID(),
    provider: 'llamacpp',
    model: 'model-a',
    profile: 'balanced',
    source: 'account',
    user: member.id,
    promptTokens: 10,
    completionTokens: 5,
    queueWaitMs: 100,
    timeToFirstTokenMs: 1000,
    totalMs: 4000,
    status: 'completed',
    createdAt: new Date(now - 1000),
    ...over,
  });
  const old = event({ createdAt: new Date(now - 10 * DAY_MS), model: 'model-b' });
  // As written before this feature: no source, and only completed ones.
  delete old.source;

  await UsageEvent.create([
    event(),
    event({ profile: 'fast', totalMs: 8000, queueWaitMs: 300 }),
    event({ user: admin.id }),
    event({ source: 'guest', user: null, totalMs: 2000 }),
    event({ source: 'guest', user: null, status: 'failed', promptTokens: 999 }),
    event({ status: 'cancelled', totalMs: 1 }),
    event({ status: 'timed_out', totalMs: 999999 }),
  ]);
  await UsageEvent.collection.insertOne(old);

  const reply = (over) => ({
    conversation: new mongoose.Types.ObjectId(),
    user: member.id,
    role: 'assistant',
    content: SECRET_TEXT,
    model: 'model-a',
    profile: 'balanced',
    ...over,
  });
  await Message.create([
    reply({ feedback: 'like' }),
    reply({ feedback: 'dislike' }),
    reply({ feedback: 'dislike', profile: 'fast' }),
    reply({ feedback: 'dislike', deletedAt: new Date() }),
    // Rated before modes were stored with the reply.
    reply({ feedback: 'like', profile: null }),
    reply({}),
  ]);

  const week = await usage('?days=7&offset=330');
  assert.deepEqual(week.totals, { accountAnswers: 3, guestAnswers: 1, users: 2, tokens: 60, likes: 2, dislikes: 2 });
  const recent = week.daily.filter((d) => d.accountAnswers || d.guestAnswers);
  assert.equal(recent.length, 1);
  assert.deepEqual([recent[0].accountAnswers, recent[0].guestAnswers, recent[0].users, recent[0].tokens], [3, 1, 2, 60]);

  const { since, ...counts } = week.outcomes;
  assert.ok(Math.abs(Date.parse(since) - (now - 1000)) < 5, 'older records do not say when tracking began');
  assert.deepEqual(counts, { completed: 4, cancelled: 1, failed: 1, timedOut: 1 });

  // Only completed answers say how fast answers are.
  assert.deepEqual(week.speed.totalMs, { count: 4, p50: 4000, p95: 8000 });
  assert.deepEqual(week.speed.queueWaitMs, { count: 4, p50: 100, p95: 300 });

  assert.deepEqual(week.modes, [
    { id: 'balanced', answers: 3, likes: 1, dislikes: 1 },
    { id: 'fast', answers: 1, likes: 0, dislikes: 1 },
    { id: 'unknown', answers: 0, likes: 1, dislikes: 0 },
  ]);
  assert.deepEqual(week.models, [{ id: 'model-a', answers: 4, likes: 2, dislikes: 2 }]);

  const month = await usage('?days=30');
  assert.equal(month.daily.length, 30);
  assert.equal(month.totals.accountAnswers, 4, 'an older record counts as a signed-in answer');
  assert.equal(month.outcomes.completed, 4, 'but not toward the success rate');
  assert.equal(month.models.find((m) => m.id === 'model-b').answers, 1);
});

test('the figures carry no text and no identity', async () => {
  const raw = JSON.stringify(await usage('?days=90'));
  assert.ok(!raw.includes(SECRET_TEXT));
  assert.ok(!raw.includes(String(member.id)));
  assert.ok(!raw.includes('@atozasai.com'));
});

test('a range or time zone that does not exist is refused', async () => {
  for (const query of ['?days=8', '?days=abc', '?days=7&offset=9999', '?offset=1.5', '?offset=$gt']) {
    assert.equal((await call(admin, 'GET', `${PATH}${query}`)).status, 400, query);
  }
});

test('the queue can be paused and resumed, and the status says so', async () => {
  const paused = async () => (await call(admin, 'GET', '/admin/ai/status')).body.data.queue.paused;
  assert.equal(await paused(), false);
  assert.equal((await call(admin, 'POST', '/admin/ai/queue/pause')).status, 200);
  assert.equal(await paused(), true);
  assert.equal((await call(admin, 'POST', '/admin/ai/queue/resume')).status, 200);
  assert.equal(await paused(), false);
});
