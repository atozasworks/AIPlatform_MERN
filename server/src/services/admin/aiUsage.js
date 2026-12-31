import { UsageEvent } from '../../models/UsageEvent.js';
import { Message } from '../../models/Message.js';

/**
 * Figures behind the admin panel's AI page. Counts and timings only: no prompt,
 * answer or user name is read here.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Timings are worked out from the newest answers, so the cost stays bounded. */
export const SPEED_SAMPLE_LIMIT = 5000;

/**
 * The last `days` calendar days, today included, in the viewer's time zone.
 *
 * @param {number} days
 * @param {number} offsetMinutes  Minutes ahead of UTC (India: 330)
 * @returns {{ from: Date, to: Date, dates: string[], timezone: string }}
 */
export function usageRange(days, offsetMinutes = 0, now = Date.now()) {
  const shift = offsetMinutes * 60 * 1000;
  const today = Math.floor((now + shift) / DAY_MS) * DAY_MS;
  const first = today - (days - 1) * DAY_MS;
  const abs = Math.abs(offsetMinutes);
  const two = (n) => String(n).padStart(2, '0');
  return {
    from: new Date(first - shift),
    to: new Date(now),
    dates: Array.from({ length: days }, (_, i) =>
      new Date(first + i * DAY_MS).toISOString().slice(0, 10),
    ),
    timezone: `${offsetMinutes < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`,
  };
}

/** Median and 95th percentile (nearest rank) of the values that are numbers. */
export function speedSummary(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, p50: null, p95: null };
  const at = (p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
  return { count: sorted.length, p50: at(50), p95: at(95) };
}

/**
 * Puts answer counts and ratings side by side, most used first.
 * Both inputs are `[{ _id, ... }]` groups keyed by mode or model.
 */
export function mergeGroups(answerGroups, ratingGroups) {
  const rows = new Map();
  const row = (id) => {
    const key = id || 'unknown';
    if (!rows.has(key)) rows.set(key, { id: key, answers: 0, likes: 0, dislikes: 0 });
    return rows.get(key);
  };
  for (const g of answerGroups) row(g._id).answers += g.answers;
  for (const g of ratingGroups) {
    row(g._id).likes += g.likes;
    row(g._id).dislikes += g.dislikes;
  }
  return [...rows.values()].sort(
    (a, b) => b.answers - a.answers || b.likes + b.dislikes - (a.likes + a.dislikes) || a.id.localeCompare(b.id),
  );
}

const isGuest = { $eq: ['$source', 'guest'] };
const tokens = { $add: ['$promptTokens', '$completionTokens'] };

export async function getAiUsage({ days, offset = 0 }) {
  const { from, to, dates, timezone } = usageRange(days, offset);
  const inRange = { createdAt: { $gte: from, $lte: to } };
  const completed = { ...inRange, status: 'completed' };
  const answersBy = (field) =>
    UsageEvent.aggregate([
      { $match: completed },
      { $group: { _id: `$${field}`, answers: { $sum: 1 } } },
    ]);

  const [perDay, users, byStatus, firstTracked, timings, modes, models, ratings] = await Promise.all([
    UsageEvent.aggregate([
      { $match: completed },
      {
        $group: {
          _id: {
            day: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } },
            guest: isGuest,
            user: '$user',
          },
          answers: { $sum: 1 },
          tokens: { $sum: tokens },
        },
      },
      {
        $group: {
          _id: '$_id.day',
          accountAnswers: { $sum: { $cond: ['$_id.guest', 0, '$answers'] } },
          guestAnswers: { $sum: { $cond: ['$_id.guest', '$answers', 0] } },
          users: { $sum: { $cond: ['$_id.guest', 0, 1] } },
          tokens: { $sum: '$tokens' },
        },
      },
    ]),
    UsageEvent.aggregate([
      { $match: { ...completed, user: { $ne: null } } },
      { $group: { _id: '$user' } },
      { $count: 'total' },
    ]),
    UsageEvent.aggregate([
      { $match: { ...inRange, source: { $exists: true } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    UsageEvent.findOne({ source: { $exists: true } }).sort({ createdAt: 1 }).select('createdAt').lean(),
    UsageEvent.find(completed)
      .sort({ createdAt: -1 })
      .limit(SPEED_SAMPLE_LIMIT)
      .select('-_id queueWaitMs timeToFirstTokenMs totalMs')
      .lean(),
    answersBy('profile'),
    answersBy('model'),
    Message.aggregate([
      // `$type` as well as the date: it is what lets the query use the index.
      { $match: { ...inRange, feedback: { $type: 'string' }, role: 'assistant', deletedAt: null } },
      {
        $group: {
          _id: { profile: '$profile', model: '$model' },
          likes: { $sum: { $cond: [{ $eq: ['$feedback', 'like'] }, 1, 0] } },
          dislikes: { $sum: { $cond: [{ $eq: ['$feedback', 'dislike'] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const dayById = new Map(perDay.map((d) => [d._id, d]));
  const daily = dates.map((date) => {
    const d = dayById.get(date);
    return {
      date,
      accountAnswers: d?.accountAnswers || 0,
      guestAnswers: d?.guestAnswers || 0,
      users: d?.users || 0,
      tokens: d?.tokens || 0,
    };
  });
  const sum = (key) => daily.reduce((total, d) => total + d[key], 0);

  const statusCount = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
  const ratingsBy = (field) =>
    ratings.map((r) => ({ _id: r._id[field], likes: r.likes, dislikes: r.dislikes }));

  return {
    range: { days, from, to },
    totals: {
      accountAnswers: sum('accountAnswers'),
      guestAnswers: sum('guestAnswers'),
      users: users[0]?.total || 0,
      tokens: sum('tokens'),
      likes: ratings.reduce((n, r) => n + r.likes, 0),
      dislikes: ratings.reduce((n, r) => n + r.dislikes, 0),
    },
    daily,
    outcomes: {
      // Failures, stops and guests are only known from this moment on.
      since: firstTracked?.createdAt || null,
      completed: statusCount.completed || 0,
      cancelled: statusCount.cancelled || 0,
      failed: statusCount.failed || 0,
      timedOut: statusCount.timed_out || 0,
    },
    speed: {
      queueWaitMs: speedSummary(timings.map((t) => t.queueWaitMs)),
      timeToFirstTokenMs: speedSummary(timings.map((t) => t.timeToFirstTokenMs)),
      totalMs: speedSummary(timings.map((t) => t.totalMs)),
    },
    modes: mergeGroups(modes, ratingsBy('profile')),
    models: mergeGroups(models, ratingsBy('model')),
  };
}

export default getAiUsage;
