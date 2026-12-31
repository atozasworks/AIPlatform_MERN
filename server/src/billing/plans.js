import atozasPlans from './atozasPlans.cjs';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const { createAtozasPlans } = atozasPlans;

/**
 * ATOZAS plans for this app (billing app_id "atozasai").
 *
 * Which plan a person has, and what it unlocks, is decided on atozasindia.in:
 * this module only asks. `atozasPlans.cjs` is the unchanged ATOZAS kit and
 * `atozas-features.json` (same folder) is the feature list by plan; the
 * homepage keeps an identical copy as billing/config/features/atozasai.json.
 *
 * Safe by default: without ATOZAS_CLIENT_ID / ATOZAS_CLIENT_SECRET, while
 * atozasindia.in cannot be reached, with ATOZAS_BILLING_ENFORCE=off, or until
 * ATOZAS says the paid plans are on sale, nothing is refused and every route
 * behaves exactly as it did before.
 *
 * No payment happens in this app. A refused request gets HTTP 402 with
 * `{ code: 'ATOZAS_PLAN', error: 'limit_reached' | 'upgrade_required', message }`
 * and the browser sends the person to /plans, which links to the checkout on
 * atozasindia.in.
 *
 * The AI itself is untouched: answers still come from the self-hosted model.
 * They are counted here per person and day ("ai_messages"), not charged in
 * Atozas Credits.
 */
export const plans = createAtozasPlans({
  appId: 'atozasai',
  // The SSO client this app already signs in with; the same pair opens the billing API.
  clientId: env.atozas.clientId,
  clientSecret: env.atozas.clientSecret,
  // Where the checkout comes back to when the buyer did not start from a page of this app.
  returnUrl: `${String(env.frontendUrl).replace(/\/+$/, '')}/plans`,
  getUser: (req) => planUser(req),
});

/**
 * The signed-in person as ATOZAS knows them. Every login path of this app
 * verifies the email (email OTP, Google, ATOZAS SSO), so the email is the link
 * to their ATOZAS plan; the app's own id is the fallback (counted as Free).
 */
export function planUser(req) {
  const user = req.user;
  return user ? { email: user.email, id: String(user._id) } : null;
}

/**
 * A visitor of the pre-login chat: always Free, counted under the anonymous
 * `guest_sid` id that already owns their guest sessions (middleware/guest.js).
 * Per browser, not per IP: many people share one address behind a mobile
 * carrier, and the first of them must not use up the allowance of the rest.
 * The IP-scoped admission limits of that chat stay as they are.
 */
export function guestPlanUser(req) {
  return req.guestId ? { id: `guest-${req.guestId}` } : null;
}

/**
 * Route middleware for one feature of atozas-features.json. Place it after
 * `requireAuth`. Options are those of the kit's `requireFeature`:
 *   count  uses this request costs (default 1; 0 = only "does the plan have it")
 *   total  (req) => how many the person keeps now, for a "total" feature
 *   when   (req) => boolean, check only then
 * A counted use is given back when the handler that follows answers with an error.
 */
export function planGate(key, opts = {}) {
  const gate = plans.requireFeature(key, opts);
  return (req, res, next) =>
    gate(req, res, (err) => {
      // Reached only when the request may go on: a refused one was answered with 402.
      const refund = req.atozasRefund;
      if (typeof refund === 'function' && req.atozasRefundWatched !== refund) {
        req.atozasRefundWatched = refund;
        res.once('finish', () => {
          if (res.statusCode >= 400) Promise.resolve().then(refund).catch(() => {});
        });
      }
      next(err);
    });
}

/**
 * The same check for handlers that must decide inside their own flow: the chat
 * streams count a message only after their replay and duplicate paths, so a
 * retried request never costs a second message. Never throws.
 *
 * Returns `{ allowed, body, refund }`: `body` is the HTTP 402 answer when
 * refused, `refund()` gives the use back when the work could not be started.
 */
export async function usePlanFeature(who, key, opts = {}) {
  try {
    const state = await plans.use(who, key, opts);
    if (!state.allowed) {
      return { allowed: false, body: plans.refusal(state), refund() {} };
    }
    return {
      allowed: true,
      body: null,
      refund() {
        // Nothing was counted when ATOZAS did not answer.
        if (!state.error) plans.refund(who, key).catch(() => {});
      },
    };
  } catch (err) {
    logger.warn({ err: err?.message, feature: key }, 'ATOZAS plan check failed; request allowed');
    return { allowed: true, body: null, refund() {} };
  }
}

export default plans;
