import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * End-to-end test of `PATCH /auth/me`: what a signed-in user may change about
 * their own account from the Settings page (display name, default answer
 * mode), and what they may not.
 *
 * Requires MongoDB and Redis to be running.
 * Run with:  npm run test:e2e
 */

const RUN_ID = crypto.randomBytes(4).toString('hex');

// env.js snapshots process.env at import time, so configuration must be set
// before any application module is loaded.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/atozas_e2e_account_${RUN_ID}`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.REDIS_PREFIX = `atozas-e2e-account-${RUN_ID}`;
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.EMBEDDING_ENABLED = 'false';

let apiServer;
let baseUrl;
let mongoose;
let closeRedis;
let User;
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

  const [userModule, tokens] = await Promise.all([
    import('../../src/models/User.js'),
    import('../../src/utils/tokens.js'),
  ]);
  User = userModule.User;

  const makeUser = async (label, name) => {
    const user = await User.create({
      email: `e2e-account-${label}-${RUN_ID}@atozasai.com`,
      name,
      emailVerified: true,
    });
    return {
      id: String(user._id),
      email: user.email,
      cookie: `${tokens.COOKIE_NAMES.access}=${tokens.signAccessToken(user)}`,
    };
  };
  alice = await makeUser('alice', 'Alice Original');
  bob = await makeUser('bob', 'Bob Original');
});

after(async () => {
  apiServer?.closeAllConnections?.();
  await new Promise((resolve) => apiServer?.close(resolve));
  await mongoose?.connection.dropDatabase().catch(() => {});
  await mongoose?.disconnect().catch(() => {});
  await closeRedis?.().catch(() => {});
});

test('changing account details needs a signed-in user', async () => {
  const { status } = await call(null, 'PATCH', '/auth/me', { name: 'Nobody' });
  assert.equal(status, 401);
});

test('a new account has no saved answer mode', async () => {
  const { status, body } = await call(alice, 'GET', '/auth/me');
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.user.name, 'Alice Original');
  assert.equal(body.data.user.settings.defaultProfile, '');
});

test('the name is saved trimmed and comes back from /auth/me', async () => {
  const { status, body } = await call(alice, 'PATCH', '/auth/me', { name: '  Alice Rao  ' });
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.user.name, 'Alice Rao');
  assert.equal(body.data.user.email, alice.email);
  assert.equal(body.data.user.passwordHash, undefined);
  assert.equal(body.data.user.refreshTokenVersion, undefined);

  const me = await call(alice, 'GET', '/auth/me');
  assert.equal(me.body.data.user.name, 'Alice Rao');

  // Nobody else's account moved.
  assert.equal((await User.findById(bob.id).lean()).name, 'Bob Original');
});

test('a name in another script is accepted', async () => {
  const { status, body } = await call(alice, 'PATCH', '/auth/me', { name: 'ಆಲಿಸ್ ರಾವ್' });
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.user.name, 'ಆಲಿಸ್ ರಾವ್');
  await call(alice, 'PATCH', '/auth/me', { name: 'Alice Rao' });
});

test('an unusable name is refused and the old one is kept', async () => {
  for (const name of ['', '   ', 'x'.repeat(121), '<script>alert(1)</script>', 'Two\nLines', 42]) {
    const { status } = await call(alice, 'PATCH', '/auth/me', { name });
    assert.equal(status, 400, `accepted ${JSON.stringify(name)}`);
  }
  assert.equal((await User.findById(alice.id).lean()).name, 'Alice Rao');
});

test('only the name and the answer mode can be changed this way', async () => {
  const attempts = [
    { email: 'attacker@example.test' },
    { roles: ['admin'] },
    { name: 'Alice Rao', roles: ['admin'] },
    { emailVerified: false },
    { settings: { defaultProfile: 'fast' } },
    {},
  ];
  for (const body of attempts) {
    const { status } = await call(alice, 'PATCH', '/auth/me', body);
    assert.equal(status, 400, `accepted ${JSON.stringify(body)}`);
  }

  const stored = await User.findById(alice.id).lean();
  assert.equal(stored.email, alice.email);
  assert.deepEqual(stored.roles, ['user']);
  assert.equal(stored.emailVerified, true);
  assert.equal(stored.settings.defaultProfile, '');
});

test('the default answer mode is saved, changed and cleared', async () => {
  const set = await call(alice, 'PATCH', '/auth/me', { defaultProfile: 'detailed' });
  assert.equal(set.status, 200, JSON.stringify(set.body.error));
  assert.equal(set.body.data.user.settings.defaultProfile, 'detailed');
  // The other settings are untouched.
  assert.equal(set.body.data.user.settings.theme, 'system');
  assert.equal(set.body.data.user.name, 'Alice Rao');

  const me = await call(alice, 'GET', '/auth/me');
  assert.equal(me.body.data.user.settings.defaultProfile, 'detailed');

  const changed = await call(alice, 'PATCH', '/auth/me', { defaultProfile: 'fast' });
  assert.equal(changed.body.data.user.settings.defaultProfile, 'fast');

  const cleared = await call(alice, 'PATCH', '/auth/me', { defaultProfile: '' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.user.settings.defaultProfile, '');

  assert.equal((await User.findById(bob.id).lean()).settings.defaultProfile, '');
});

test('an answer mode the server does not know is refused', async () => {
  await call(alice, 'PATCH', '/auth/me', { defaultProfile: 'balanced' });
  for (const defaultProfile of ['turbo', 'Balanced', '__proto__', 7, null]) {
    const { status } = await call(alice, 'PATCH', '/auth/me', { defaultProfile });
    assert.equal(status, 400, `accepted ${JSON.stringify(defaultProfile)}`);
  }
  assert.equal((await User.findById(alice.id).lean()).settings.defaultProfile, 'balanced');
});

test('name and answer mode can be saved together', async () => {
  const { status, body } = await call(bob, 'PATCH', '/auth/me', {
    name: 'Bob K',
    defaultProfile: 'coding',
  });
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.data.user.name, 'Bob K');
  assert.equal(body.data.user.settings.defaultProfile, 'coding');
});
