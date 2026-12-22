/**
 * ATOZAS plans in the browser (server side: server/src/billing/plans.js).
 *
 * The browser only shows the plan and its limits. Every lock is decided by the
 * server, which answers HTTP 402 `{ code: 'ATOZAS_PLAN' }` when a plan does not
 * allow something; `watchUpgrades` (started in App.jsx) then opens the upgrade
 * dialog that leads to /plans. Payment happens on atozasindia.in, never here.
 */
import { useAtozasPlan } from '../atozas/atozasPlansReact.js';
import { tryRefresh } from './api.js';
import { useAuth } from '../store/auth.js';

/** This app's id in the ATOZAS price list. */
export const ATOZAS_APP = 'atozasai';
/** The price list page of this app. */
export const PLANS_URL = '/plans';
/** violet-600: the colour of the app's own buttons. */
export const PLAN_ACCENT = '#7c3aed';

const readMe = (fresh) =>
  fetch(`/api/v1/billing/me${fresh ? '?fresh=1' : ''}`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  }).then((r) => r.json());

/**
 * GET /api/v1/billing/me. That route never answers 401 (visitors may read the
 * price list), so an expired access cookie shows as "not signed in": refresh
 * the session once, like api.js does on a 401, and ask again.
 */
export async function fetchPlan(fresh) {
  let me = await readMe(fresh);
  if (
    me &&
    me.signed_in === false &&
    useAuth.getState().status === 'authenticated' &&
    (await tryRefresh())
  ) {
    me = await readMe(fresh);
  }
  return me;
}

/** The current person's plan (Free for visitors). Loads again when the account changes. */
export function usePlan() {
  const userId = useAuth((s) => s.user?.id || s.user?._id || null);
  return useAtozasPlan(fetchPlan, [userId]);
}

/** "Single Pro", "Free": the name of the plan as the person bought it. */
export function planLabel(plan) {
  return (plan && (plan.planName || plan.tierLabel)) || 'Free';
}
