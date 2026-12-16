import { UsageEvent } from '../../models/UsageEvent.js';
import { logger } from '../../config/logger.js';

/**
 * Records how one generation ended. Never throws: losing a statistic must not
 * turn a delivered answer into an error.
 *
 * Called once per job, after the last attempt. No prompt or answer text is
 * stored, and for a guest no identifier either.
 *
 * @param {object} event  UsageEvent fields
 * @param {'account'|'guest'} event.source
 * @param {'completed'|'cancelled'|'failed'|'timed_out'} event.status
 */
export async function recordUsage(event) {
  try {
    await UsageEvent.create({
      ...event,
      // A job can end before its engine is chosen (for example, a stale one).
      provider: event.provider || 'unknown',
      model: event.model || 'unknown',
    });
  } catch (err) {
    logger.warn({ err: err.message, jobId: event.jobId }, 'Usage event was not recorded');
  }
}

export default recordUsage;
