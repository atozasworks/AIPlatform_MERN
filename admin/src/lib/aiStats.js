/** Wording and arithmetic of the AI page, kept apart from its markup. */

/** The names users see for the answer modes (client/src/components/chat/ModePicker.jsx). */
const MODE_LABELS = {
  fast: 'Fast',
  balanced: 'Balanced',
  detailed: 'Detailed',
  'rag-grounded': 'My documents',
  current: 'Live web',
  coding: 'Coding',
  summarization: 'Summarize',
  translation: 'Translate',
  unknown: 'Not recorded',
};

export const modeLabel = (id) => (Object.hasOwn(MODE_LABELS, id) ? MODE_LABELS[id] : id);
export const modelLabel = (id) => (id === 'unknown' ? 'Not recorded' : id);

/** 1,284 in full; 12.9K and 4.2M once the digits stop helping. */
export function formatCount(n) {
  const value = Number(n) || 0;
  if (value < 10_000) return value.toLocaleString('en-US');
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1000;
  if (seconds < 9.95) return `${seconds.toFixed(1)} s`;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}

/** A share as a whole percent; '—' when there is nothing to take a share of. */
export function formatPercent(part, whole) {
  if (!whole) return '—';
  const percent = (part / whole) * 100;
  // 99.6% must not read as "100%", nor 0.4% as "0%".
  if (percent > 99 && percent < 100) return `${(Math.floor(percent * 10) / 10).toFixed(1)}%`;
  if (percent > 0 && percent < 1) return '<1%';
  return `${Math.round(percent)}%`;
}

/** Answers that reached the user, of those the user did not stop themselves. */
export function successRate({ completed, failed, timedOut }) {
  return formatPercent(completed, completed + failed + timedOut);
}

/** `2026-12-16` is a day, not a moment: it must not shift with the time zone. */
export function formatDay(date, options = { day: 'numeric', month: 'short' }) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
}

/** Round, whole-number axis ticks from 0 up to at least `max`. */
export function axisTicks(max) {
  if (max <= 4) return Array.from({ length: Math.max(1, max) + 1 }, (_, i) => i);
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * power)
    .find((s) => s >= rough && Number.isInteger(s));
  const count = Math.ceil(max / step);
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

/** Which days get a label, so that they never run into each other. */
export function labelEvery(count, most = 7) {
  return Math.max(1, Math.ceil(count / most));
}
