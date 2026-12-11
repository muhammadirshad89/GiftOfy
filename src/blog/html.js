// HTML escaping and URL safety. Everything the blog renders as a string goes through these two functions.
/** Escapes text for both element content and (double- or single-quoted) attribute values. */
export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Returns the URL if it is safe to place in href/src, otherwise ''. Allowed: http(s) and mailto URLs,
 * site-relative paths ("/x", never "//x") and in-page anchors ("#x"). javascript:, data:, vbscript: and
 * anything containing control characters or whitespace are rejected (browsers ignore such characters
 * inside a scheme, so "java\tscript:" must not slip through).
 */
export function safeUrl(input, { httpsOnly = false } = {}) {
  if (typeof input !== 'string') return '';
  const u = input.trim();
  if (!u || u.length > 2048) return '';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u009f\u2028\u2029]/.test(u)) return '';
  if (/^https:\/\//i.test(u)) return u;
  if (httpsOnly) return '';
  if (/^http:\/\//i.test(u) || /^mailto:[^\s@]+@[^\s@]+$/i.test(u)) return u;
  if (/^\/(?![/\\])/.test(u) || /^#[\w-]+$/.test(u)) return u;
  return '';
}
