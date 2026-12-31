/**
 * Helpers for the Settings page. Plain functions with no React in them, so
 * they can be tested with `node --test`.
 */

export const THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  // Follows the light/dark setting of the device.
  { value: 'system', label: 'System' },
];

/** Longest display name the server accepts. */
export const MAX_NAME_LENGTH = 120;

/**
 * The answer mode a new chat starts in: the user's saved choice when the
 * server still offers it, otherwise the site default, otherwise the first mode
 * on offer. A saved mode can stop being offered (for example "Live web" when
 * web search is switched off), so it is never trusted blindly.
 */
export function pickDefaultProfile(profiles, preferred, siteDefault) {
  const ids = (Array.isArray(profiles) ? profiles : []).map((p) => p?.id).filter(Boolean);
  if (preferred && ids.includes(preferred)) return preferred;
  if (siteDefault && ids.includes(siteDefault)) return siteDefault;
  // Before the catalogue has loaded there is nothing to check against.
  if (!ids.length) return siteDefault || 'balanced';
  return ids[0];
}

/**
 * Checks a display name the way the server does, so the user sees the problem
 * before saving.
 * @returns {string|null} a message for the user, or null when the name is fine
 */
export function nameProblem(value) {
  const name = String(value ?? '').trim();
  if (!name) return 'Enter a name.';
  if (name.length > MAX_NAME_LENGTH) return `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f<>]/.test(name)) return 'Remove the characters < and > from the name.';
  return null;
}

/** How the account was created, in words. '' when unknown. */
export function signInMethodLabel(user) {
  if (user?.provider === 'atozas') return 'ATOZAS account';
  if (user?.provider === 'google' || user?.googleId) return 'Google';
  if (user?.provider === 'email' || user?.provider === 'password') return 'Email';
  return '';
}
