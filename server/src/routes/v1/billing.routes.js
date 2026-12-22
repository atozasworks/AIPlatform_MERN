import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { plans } from '../../billing/plans.js';

const router = Router();

/**
 * The price list is public, so a missing or expired session is a visitor here,
 * not a 401. Reuses `requireAuth` (cookie or Bearer) and swallows its refusal.
 */
function optionalAuth(req, res, next) {
  let done = false;
  requireAuth(req, res, () => {
    if (done) return;
    done = true;
    next();
  });
}

// GET /api/v1/billing/me — the caller's ATOZAS plan and what it unlocks in this app.
// `?fresh=1` skips the one-minute cache (used right after a checkout).
router.get('/me', optionalAuth, plans.meHandler);

export default router;
