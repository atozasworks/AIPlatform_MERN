/**
 * ATOZAS plans for an app's server: which plan a person has, which features that plan unlocks,
 * and how many times they have used a counted feature. Node 18+, no dependencies.
 *
 * Copy this file and your app's `atozas-features.json` next to each other on the server.
 *
 *   // CommonJS
 *   const { createAtozasPlans } = require('./atozas/atozasPlans.cjs');
 *   // ES modules
 *   import atozasPlans from './atozas/atozasPlans.cjs';
 *   const { createAtozasPlans } = atozasPlans;
 *
 *   const plans = createAtozasPlans({
 *     appId: 'ullaapp',
 *     // Who is this request from? Return null for a visitor. Give `sub` (the ATOZAS id from SSO) when
 *     // the app has it, else `email`; `id` is the app's own id, used when the person has neither.
 *     getUser: (req) => req.user ? { sub: req.user.atozasSub, email: req.user.email, id: req.user._id } : null,
 *   });
 *
 *   app.use('/api/billing', plans.router());                                  // GET /api/billing/me
 *   app.post('/api/ai/chat', auth, plans.requireFeature('ai_chat'), handler);          // counted: 1 use
 *   app.get('/api/export', auth, plans.requireFeature('export_pdf', { count: 0 }), h); // only "is it in the plan"
 *
 * A refused request gets HTTP 402 and
 *   { ok: false, error: 'upgrade_required' | 'limit_reached', code: 'ATOZAS_PLAN', feature, message, tier,
 *     tier_label, min_tier, min_tier_label, limit, used, period, resets_at, upgrade_url, pricing_url }
 * The price list page of the app and the upgrade dialog (billing/kit/react, atozas-plans.js) read that.
 *
 * Environment (all optional except the two secrets):
 *   ATOZAS_CLIENT_ID, ATOZAS_CLIENT_SECRET   the app's ATOZAS SSO client: the same pair it logs in with
 *   ATOZAS_APP_ID            billing app_id when it differs from the client id
 *   ATOZAS_ISSUER            default https://atozasindia.in (https://atozasindia.in/sso is read the same)
 *   ATOZAS_BILLING_ENFORCE   auto (default) | off
 *                            auto: refuse only when ATOZAS says the app's paid plans can be bought.
 *                            off:  never refuse (a switch to turn the locks off without a deploy).
 *   APP_PUBLIC_URL           where checkout comes back to by default
 *
 * Safe by default: without the two secrets, or while ATOZAS cannot be reached, NOTHING is refused
 * (the app works as it did before) and /me answers from atozas-features.json with tier "free".
 * Server side only: the client secret must never reach the browser.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_ISSUER = 'https://atozasindia.in';
const ORDER = ['free', 'basic', 'pro', 'advanced', 'business'];
const RANK = { free: 0, basic: 10, plus: 10, pro: 30, advanced: 40, business: 50 };
const LABEL = { free: 'Free', basic: 'Plus', plus: 'Plus', pro: 'Pro', advanced: 'Advanced', business: 'Business' };
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function tierRank(tier) {
  const key = String(tier || '').toLowerCase();
  return Object.prototype.hasOwnProperty.call(RANK, key) ? RANK[key] : 0;
}

/** The value of a feature on a tier: the nearest tier at or below it that the list names. */
function valueFor(feature, tier) {
  const tiers = (feature && feature.tiers) || {};
  const at = Math.max(0, ORDER.indexOf(tier === 'plus' ? 'basic' : tier));
  for (let i = at; i >= 0; i--) {
    const v = tiers[ORDER[i]] !== undefined ? tiers[ORDER[i]] : (ORDER[i] === 'basic' ? tiers.plus : undefined);
    if (v !== undefined && v !== null) {
      return v === 'unlimited' ? true : v;
    }
  }
  return false;
}

function readFeatures(source) {
  let data = source;
  if (typeof source === 'string') {
    try {
      data = JSON.parse(fs.readFileSync(source, 'utf8'));
    } catch (e) {
      console.warn(`[atozas-plans] no feature list at ${source}: ${e.message}`);
      data = null;
    }
  }
  const list = (data && Array.isArray(data.features)) ? data.features : [];
  const byKey = {};
  for (const f of list) {
    if (f && typeof f.key === 'string') {
      byKey[f.key] = { period: 'month', ai: false, unit: '', description: '', ...f, tiers: f.tiers || {} };
    }
  }
  return byKey;
}

function createAtozasPlans(options = {}) {
  const env = process.env;
  // Some apps keep the SSO address (https://atozasindia.in/sso) in ATOZAS_ISSUER: billing is beside it, not under it.
  const issuer = String(options.issuer || env.ATOZAS_ISSUER || DEFAULT_ISSUER).trim().replace(/\/+$/, '').replace(/\/sso$/i, '');
  const clientId = String(options.clientId || env.ATOZAS_CLIENT_ID || '').trim();
  const clientSecret = String(options.clientSecret || env.ATOZAS_CLIENT_SECRET || '');
  const appId = String(options.appId || env.ATOZAS_APP_ID || clientId || '').trim().toLowerCase();
  const sendAppId = Boolean(appId && appId !== clientId.toLowerCase());
  const enforceMode = String(options.enforce || env.ATOZAS_BILLING_ENFORCE || 'auto').trim().toLowerCase();
  const returnUrl = String(options.returnUrl || env.APP_PUBLIC_URL || '');
  const cacheTtlMs = Math.max(0, Number(options.cacheTtlMs ?? 60000));
  const timeoutMs = Math.max(1000, Number(options.timeoutMs ?? 4000));
  const getUser = typeof options.getUser === 'function'
    ? options.getUser
    : (req) => req.user || (req.session && req.session.user) || null;
  const features = readFeatures(options.features || options.featuresFile || env.ATOZAS_FEATURES_FILE || path.join(__dirname, 'atozas-features.json'));

  let problem = '';
  try {
    const u = new URL(issuer);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname))) {
      problem = 'ATOZAS_ISSUER must use https:// (http:// only for localhost).';
    }
  } catch (e) {
    problem = 'ATOZAS_ISSUER must be a full URL such as https://atozasindia.in.';
  }
  if (!problem && typeof fetch !== 'function') problem = 'Node 18 or newer is required (global fetch).';
  if (!problem && (!clientId || !clientSecret)) problem = 'ATOZAS_CLIENT_ID and ATOZAS_CLIENT_SECRET are not set.';
  const configured = !problem;
  if (!configured) {
    console.warn(`[atozas-plans] ${problem} Plan locks are off; everyone gets the app as before.`);
  }

  const cache = new Map(); // subject key -> { at, data }
  let downUntil = 0;       // after a failed call, do not make every request wait for the timeout

  const links = () => ({
    upgrade_url: `${issuer}/billing/checkout.php?app=${encodeURIComponent(appId)}&source_app=${encodeURIComponent(appId)}`
      + (/^https?:\/\//i.test(returnUrl) ? `&return_url=${encodeURIComponent(returnUrl)}` : ''),
    pricing_url: `${issuer}/pricing#app-${encodeURIComponent(appId)}`,
    account_url: `${issuer}/billing/account.php`,
    plans_script: `${issuer}/billing/client/atozas-plans.js`,
    issuer,
  });

  /** { query, key } for the API from what getUser gave, or null for a visitor with no id at all. */
  function subject(user) {
    if (user === null || user === undefined || user === false) return null;
    const u = typeof user === 'object' ? user : { id: user };
    const sub = String(u.sub ?? u.atozasSub ?? u.atozas_sub ?? '').trim();
    const email = String(u.email ?? '').trim().toLowerCase();
    const id = String(u.id ?? u._id ?? u.userId ?? '').trim();
    if (/^\d+$/.test(sub)) return { query: { user: sub }, key: `s:${sub}` };
    if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { query: { email }, key: `m:${email}` };
    const local = id.replace(/[^A-Za-z0-9_.:@-]/g, '').slice(0, 64);
    return local ? { query: { local }, key: `l:${local}` } : null;
  }

  async function call(method, file, { query = {}, body = null } = {}) {
    if (!configured) return { ok: false, error: 'not_configured', http_status: 0 };
    if (Date.now() < downUntil) return { ok: false, error: 'unreachable', http_status: 0 };
    const url = new URL(`${issuer}/billing/api/${file}`);
    const all = sendAppId ? { app: appId, ...query } : query;
    for (const [k, v] of Object.entries(all)) url.searchParams.set(k, String(v));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          'X-Atozas-Client-Id': clientId,
          'X-Atozas-Client-Secret': clientSecret,
          'User-Agent': 'atozas-plans-node/1.0',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(sendAppId ? { app: appId, ...body } : body) : undefined,
        redirect: 'error',
        signal: controller.signal,
      });
      let data = null;
      try {
        data = JSON.parse(await res.text());
      } catch (e) {
        data = null;
      }
      if (!data || typeof data !== 'object') {
        if (res.status >= 500 || res.status === 404) downUntil = Date.now() + 15000;
        return { ok: false, error: 'bad_response', http_status: res.status };
      }
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          console.error(`[atozas-plans] ${file} refused (HTTP ${res.status}): ${data.message || ''}`);
        }
        if (res.status >= 500) downUntil = Date.now() + 15000;
        return { ...data, ok: false, error: String(data.error || `http_${res.status}`), http_status: res.status };
      }
      return data;
    } catch (err) {
      downUntil = Date.now() + 15000;
      console.error(`[atozas-plans] ${file} failed: ${(err && err.name === 'AbortError') ? 'timeout' : (err && err.message) || err}`);
      return { ok: false, error: 'unreachable', http_status: 0 };
    } finally {
      clearTimeout(timer);
    }
  }

  /** What atozas-features.json says a tier has: used when ATOZAS did not answer. */
  function localFeatures(tier) {
    const out = {};
    for (const [key, f] of Object.entries(features)) {
      const v = valueFor(f, tier);
      out[key] = {
        label: f.label || key,
        ai: Boolean(f.ai),
        enabled: v !== false,
        limit: typeof v === 'number' ? v : null,
        period: f.period,
        unit: f.unit || '',
        used: 0,
        remaining: typeof v === 'number' ? v : null,
        min_tier: ORDER.find((t) => valueFor(f, t) !== false) || null,
      };
    }
    return out;
  }

  function offline(error) {
    return {
      ok: false,
      error,
      app_id: appId,
      tier: 'free',
      tier_label: 'Free',
      tier_rank: 0,
      plan_code: null,
      plan_name: null,
      allowed: false,
      enforce: false,
      features: localFeatures('free'),
      ...links(),
    };
  }

  /**
   * The plan of one person in this app: { ok, tier, tier_label, tier_rank, plan_code, plan_name,
   * enforce, features: { key: { enabled, limit, used, remaining, period, ... } }, upgrade_url, ... }.
   * Never throws. { fresh: true } skips the cache (after ?atozas_billing=success).
   */
  async function entitlement(user, { fresh = false } = {}) {
    const s = subject(user);
    if (!s) return { ...offline('visitor'), ok: true };
    const hit = cache.get(s.key);
    if (hit && !fresh && Date.now() - hit.at < cacheTtlMs) return hit.data;
    const r = await call('GET', 'entitlements.php', { query: s.query });
    if (!r.ok) {
      return hit ? hit.data : offline(r.error);
    }
    const data = {
      ...r,
      tier: String(r.tier || 'free'),
      tier_label: r.tier_label || LABEL[r.tier] || 'Free',
      tier_rank: Number(r.tier_rank || tierRank(r.tier)),
      // An ATOZAS that does not send the feature list yet: read it from the file.
      features: r.features && Object.keys(r.features).length ? r.features : localFeatures(String(r.tier || 'free')),
      enforce: enforceMode === 'off' ? false : Boolean(r.enforce),
      ...links(),
      upgrade_url: r.upgrade_url || links().upgrade_url,
    };
    cache.set(s.key, { at: Date.now(), data });
    if (cache.size > 20000) cache.delete(cache.keys().next().value);
    return data;
  }

  /** Forget what is cached for a person (after they pay, or when a webhook says their plan changed). */
  function forget(user) {
    const s = subject(user);
    if (s) cache.delete(s.key);
  }

  /**
   * May this person use the feature now? Counts the use when it is allowed.
   *   use(user, 'ai_chat')                  one use
   *   use(user, 'ai_chat', { use: 3 })      three in one go
   *   use(user, 'ai_chat', { use: 0 })      only look: is it in the plan, how many are left
   *   use(user, 'projects', { count: 12 })  a "total" feature: the app has 12 now, may one more be added?
   * Answer: { allowed, reason: null | 'locked' | 'limit_reached', message, limit, used, remaining, ... }.
   * allowed is true whenever the locks are off or ATOZAS cannot be reached.
   */
  async function use(user, key, opts = {}) {
    const open = { ok: true, allowed: true, reason: null, feature: key, enforced: false, ...links() };
    if (enforceMode === 'off' || !configured) return open;
    const s = subject(user);
    if (!s) return open;
    const qty = opts.use === undefined ? 1 : Math.trunc(Number(opts.use) || 0);
    const body = { ...s.query, feature: key, use: qty };
    if (opts.count !== undefined && opts.count !== null) body.count = Math.max(0, Math.trunc(Number(opts.count) || 0));
    const r = qty === 0 && body.count === undefined
      ? await call('GET', 'feature.php', { query: { ...s.query, feature: key } })
      : await call('POST', 'feature.php', { body });
    if (!r.ok) return { ...open, error: r.error };
    if (qty !== 0) cache.delete(s.key); // the counters in /me changed
    const enforced = Boolean(r.enforce);
    const allowed = !enforced || (qty === 0 && body.count === undefined ? r.enabled !== false : r.allowed !== false);
    return { ...r, ...links(), upgrade_url: r.upgrade_url || links().upgrade_url, allowed, enforced, reason: allowed ? null : (r.reason || 'locked') };
  }

  /** Give uses back when the work failed after it was counted. */
  function refund(user, key, qty = 1) {
    return use(user, key, { use: -Math.abs(qty) });
  }

  /** The 402 body for a refused feature. */
  function refusal(state) {
    return {
      ok: false,
      success: false,
      code: 'ATOZAS_PLAN',
      error: state.reason === 'limit_reached' ? 'limit_reached' : 'upgrade_required',
      feature: state.feature,
      label: state.label,
      message: state.message || 'This needs a higher plan.',
      tier: state.tier,
      tier_label: state.tier_label,
      min_tier: state.min_tier ?? null,
      min_tier_label: state.min_tier_label ?? null,
      next_tier: state.next_tier ?? null,
      next_tier_label: state.next_tier_label ?? null,
      limit: state.limit ?? null,
      used: state.used ?? null,
      period: state.period ?? null,
      resets_at: state.resets_at ?? null,
      upgrade_url: state.upgrade_url,
      pricing_url: state.pricing_url,
    };
  }

  /**
   * Express middleware. Options:
   *   count  how many uses this request is (default 1; 0 = only check that the plan has the feature).
   *          A function (req) => number is also fine.
   *   total  (req) => number | Promise<number>: for "total" features, how many the person keeps now.
   *   when   (req) => boolean: check only when true (e.g. only when the request asks for the AI part).
   * After it runs, req.atozasFeature is the answer and req.atozasRefund() gives the use back.
   */
  function requireFeature(key, opts = {}) {
    return async function atozasFeatureGate(req, res, next) {
      try {
        if (typeof opts.when === 'function' && !(await opts.when(req))) return next();
        const user = await getUser(req);
        const qty = typeof opts.count === 'function' ? await opts.count(req) : (opts.count === undefined ? 1 : opts.count);
        const total = typeof opts.total === 'function' ? await opts.total(req) : undefined;
        const state = await use(user, key, { use: qty, count: total });
        req.atozasFeature = state;
        req.atozasRefund = () => (qty > 0 && total === undefined && !state.error ? refund(user, key, qty) : Promise.resolve());
        if (state.allowed) return next();
        return res.status(402).json(refusal(state));
      } catch (err) {
        console.error(`[atozas-plans] ${key}: ${(err && err.message) || err}`);
        return next(); // never break the app because of billing
      }
    };
  }

  /** Express handler for GET /me: the plan and features of the signed-in person, for the browser. */
  async function meHandler(req, res) {
    try {
      const user = await getUser(req);
      const e = await entitlement(user, { fresh: req.query && req.query.fresh === '1' });
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true,
        app_id: appId,
        signed_in: Boolean(subject(user)),
        configured,
        tier: e.tier,
        tier_label: e.tier_label,
        tier_rank: e.tier_rank,
        plan_code: e.plan_code ?? null,
        plan_name: e.plan_name ?? null,
        expires_at: e.expires_at ?? null,
        enforce: Boolean(e.enforce),
        features: e.features || {},
        ...links(),
        upgrade_url: e.upgrade_url || links().upgrade_url,
      });
    } catch (err) {
      res.json({ ok: true, app_id: appId, signed_in: false, configured, tier: 'free', tier_label: 'Free', tier_rank: 0, enforce: false, features: localFeatures('free'), ...links() });
    }
  }

  /**
   * A ready router: app.use('/api/billing', plans.router()). Pass your auth middleware when /me must
   * know the user and your app does not set req.user globally: plans.router(optionalAuth).
   */
  function router(...middleware) {
    // A plain middleware, so the kit needs no package: it answers GET <mount>/me and passes the rest on.
    const chain = [...middleware, meHandler];
    return function atozasPlansRouter(req, res, next) {
      const at = String(req.path || req.url || '').split('?')[0].replace(/\/+$/, '');
      if (req.method !== 'GET' || at !== '/me') return next();
      let i = 0;
      const step = (err) => {
        if (err) return next(err);
        const fn = chain[i];
        i += 1;
        if (!fn) return next();
        try {
          const out = fn(req, res, step);
          if (out && typeof out.catch === 'function') out.catch(next);
        } catch (e) {
          next(e);
        }
        return undefined;
      };
      return step();
    };
  }

  return {
    appId,
    configured,
    features,
    entitlement,
    use,
    refund,
    forget,
    refusal,
    requireFeature,
    meHandler,
    router,
    links,
    hasTier: (e, min) => tierRank(e && e.tier) >= tierRank(min),
  };
}

module.exports = { createAtozasPlans, tierRank, valueFor, TIER_ORDER: ORDER, TIER_LABELS: LABEL };
module.exports.default = module.exports;
