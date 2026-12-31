// @ts-nocheck
/**
 * ATOZAS plans for a React app (React 16.8+, no other dependency). Plain JavaScript without JSX,
 * so it works unchanged in CRA, Vite, Next.js (client components) and TypeScript projects.
 *
 *   import { AtozasPlansList, useAtozasPlan, watchUpgrades, PlanLock } from './atozas/atozasPlansReact';
 *
 *   // 1. Once, when the app starts (index.js / main.jsx / App):
 *   watchUpgrades({ app: 'ullaapp', plansUrl: '/plans' });
 *   //    every HTTP 402 { code: 'ATOZAS_PLAN' } answer of your server now opens the upgrade dialog.
 *
 *   // 2. The price list page (route /plans):
 *   function PlansPage() {
 *     const plan = useAtozasPlan();                     // GET /api/billing/me
 *     return <AtozasPlansList app="ullaapp" tier={plan.tier} planCode={plan.planCode} accent="#16a34a" />;
 *   }
 *
 *   // 3. Lock a part of the screen, or just read the plan:
 *   const plan = useAtozasPlan();
 *   <PlanLock plan={plan} feature="export_pdf" plansUrl="/plans"><ExportButton /></PlanLock>
 *   plan.locked('export_pdf')   // true only when the server enforces plans and the plan lacks it
 *   plan.left('ai_chat')        // uses left this period, null = no limit
 *
 * The browser only SHOWS locks. The server decides (atozasPlans.cjs: requireFeature).
 */
import { createElement, useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_ISSUER = 'https://atozasindia.in';
let scriptPromise = null;

/**
 * Load atozas-plans.js: from atozasindia.in, and if that fails from the copy in the app's own
 * public folder. Resolves to window.AtozasPlans.
 */
export function loadAtozasPlans({ issuer = DEFAULT_ISSUER, localCopy = '/atozas-plans.js' } = {}) {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('browser only'));
  }
  if (window.AtozasPlans && window.AtozasPlans.render) {
    return Promise.resolve(window.AtozasPlans);
  }
  if (scriptPromise) {
    return scriptPromise;
  }
  const add = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.setAttribute('data-manual', '');
    s.onload = () => (window.AtozasPlans ? resolve(window.AtozasPlans) : reject(new Error('AtozasPlans missing')));
    s.onerror = () => reject(new Error(`could not load ${src}`));
    document.head.appendChild(s);
  });
  scriptPromise = add(`${String(issuer).replace(/\/+$/, '').replace(/\/sso$/i, '')}/billing/client/atozas-plans.js`)
    .catch(() => add(localCopy))
    .catch((err) => {
      scriptPromise = null;
      throw err;
    });
  return scriptPromise;
}

/** Open the upgrade dialog for every refused feature (HTTP 402, code ATOZAS_PLAN). Call once. */
export function watchUpgrades(options = {}) {
  return loadAtozasPlans(options).then((P) => {
    P.watch(options);
    return P;
  }).catch(() => null);
}

/** Open the upgrade dialog yourself with the 402 answer of your server. */
export function showUpgrade(answer, options = {}) {
  return loadAtozasPlans(options).then((P) => P.showUpgrade(answer, options)).catch(() => {
    const url = options.plansUrl || (answer && answer.upgrade_url);
    if (url) window.location.assign(url);
  });
}

const defaultFetchMe = (fresh) => fetch(`/api/billing/me${fresh ? '?fresh=1' : ''}`, { credentials: 'include', headers: { Accept: 'application/json' } })
  .then((r) => r.json());

/**
 * The signed-in person's plan. fetchMe(fresh) must return the JSON of your GET /api/billing/me
 * (pass your own function when the app sends a token header: (fresh) => api.get('/billing/me').then(r => r.data)).
 * `deps` (e.g. [userId]) makes it load again when the user changes.
 */
export function useAtozasPlan(fetchMe = defaultFetchMe, deps = []) {
  const [state, setState] = useState({ loading: true, me: null });
  const fetchRef = useRef(fetchMe);
  fetchRef.current = fetchMe;

  const refresh = useCallback((fresh = false) => Promise.resolve()
    .then(() => fetchRef.current(fresh))
    .then((me) => {
      setState({ loading: false, me: me && me.ok !== false ? me : null });
      return me;
    })
    .catch(() => {
      setState({ loading: false, me: null });
      return null;
    }), []);

  useEffect(() => {
    let paid = false;
    try {
      paid = /[?&]atozas_billing=(success|trial)/.test(window.location.search);
    } catch (e) { /* no window */ }
    refresh(paid);
    const onUpgrade = () => refresh(true);
    const onShow = () => { if (document.visibilityState === 'visible') refresh(false); };
    window.addEventListener('atozas:plan-changed', onUpgrade);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.removeEventListener('atozas:plan-changed', onUpgrade);
      document.removeEventListener('visibilitychange', onShow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const me = state.me;
  const features = (me && me.features) || {};
  const enforce = Boolean(me && me.enforce);
  return {
    loading: state.loading,
    me,
    refresh,
    signedIn: Boolean(me && me.signed_in),
    tier: (me && me.tier) || 'free',
    tierLabel: (me && me.tier_label) || 'Free',
    planCode: (me && me.plan_code) || null,
    planName: (me && me.plan_name) || null,
    paid: Boolean(me && me.tier_rank > 0),
    enforce,
    features,
    /** The plan has the feature (true also while plans are not enforced). */
    has: (key) => !enforce || !features[key] || features[key].enabled !== false,
    /** Show a lock on it. */
    locked: (key) => enforce && Boolean(features[key]) && features[key].enabled === false,
    /** Uses left this period; null = no limit (or not enforced). */
    left: (key) => (enforce && features[key] && features[key].limit !== null && features[key].limit !== undefined
      ? Math.max(0, Number(features[key].remaining ?? 0)) : null),
    limit: (key) => (features[key] && features[key].limit !== undefined ? features[key].limit : null),
    minTierLabel: (key) => (features[key] && features[key].min_tier_label) || null,
    upgradeUrl: (me && me.upgrade_url) || null,
    pricingUrl: (me && me.pricing_url) || null,
    accountUrl: (me && me.account_url) || null,
  };
}

/**
 * The app's price list, exactly as atozasindia.in shows it. Buttons go to the central checkout and
 * come back to this page. Props: app (required), tier, planCode, theme ('auto' | 'light' | 'dark'),
 * accent ('#rrggbb'), heading, interval, returnUrl, compare ('open'), bundles ('hide'), issuer,
 * className, style.
 */
export function AtozasPlansList(props) {
  const { app, tier, planCode, theme, accent, heading, interval, returnUrl, compare, bundles, issuer, localCopy, className, style } = props;
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);
  const base = String(issuer || DEFAULT_ISSUER).replace(/\/+$/, '').replace(/\/sso$/i, '');

  useEffect(() => {
    let alive = true;
    loadAtozasPlans({ issuer: base, localCopy })
      .then((P) => {
        if (!alive || !ref.current) return null;
        return P.render(ref.current, { app, tier, planCode, theme, accent, heading, interval, returnUrl, compare, bundles, issuer: base });
      })
      .then((r) => { if (alive && r && r.ok === false && r.error === 'app_required') setFailed(true); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [app, tier, planCode, theme, accent, heading, interval, returnUrl, compare, bundles, base, localCopy]);

  if (failed) {
    return createElement('p', { className, style },
      createElement('a', { href: `${base}/pricing#app-${encodeURIComponent(app || '')}`, target: '_blank', rel: 'noopener noreferrer' }, 'See the plans on atozasindia.in'));
  }
  return createElement('div', { ref, className, style, 'data-atozas-plans-react': app });
}

/**
 * Wraps a part of the screen that a higher plan unlocks. Unlocked: renders the children as they
 * are. Locked: the children are dimmed and not clickable, with a lock and an "Upgrade" link on top.
 * Props: plan (from useAtozasPlan), feature, plansUrl (default '/plans'), label, children, as.
 */
export function PlanLock({ plan, feature, plansUrl = '/plans', label, children, as = 'div', style }) {
  if (!plan || !plan.locked(feature)) {
    return children ?? null;
  }
  const need = plan.minTierLabel(feature);
  const text = label || (need ? `${need} plan` : 'Upgrade');
  return createElement(as, { style: { position: 'relative', ...(style || {}) }, 'data-atozas-locked': feature },
    createElement('div', { 'aria-hidden': true, inert: '', style: { opacity: 0.45, pointerEvents: 'none', userSelect: 'none', filter: 'grayscale(0.4)' } }, children),
    createElement('a', {
      href: plansUrl,
      title: need ? `Part of the ${need} plan` : 'Upgrade to use this',
      style: {
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        textDecoration: 'none', fontWeight: 600, fontSize: 13, color: '#92400e', background: 'rgba(255,251,235,0.55)', borderRadius: 'inherit',
      },
    }, createElement('span', { 'aria-hidden': true }, '\uD83D\uDD12'), text));
}

/** A small "Free · 3 of 10 left" / "Pro" pill for a header or a feature. */
export function PlanBadge({ plan, feature, plansUrl = '/plans', style }) {
  if (!plan || plan.loading || !plan.me) {
    return null;
  }
  let text = plan.tierLabel;
  if (feature) {
    const left = plan.left(feature);
    const limit = plan.limit(feature);
    if (left !== null && typeof limit === 'number') text = `${left} of ${limit} left`;
  }
  return createElement('a', {
    href: plansUrl,
    style: {
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
      textDecoration: 'none', background: plan.paid ? '#fef3c7' : '#f1f5f9', color: plan.paid ? '#92400e' : '#475569', ...(style || {}),
    },
  }, text);
}
