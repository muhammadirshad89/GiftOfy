// Reads what the edge handler (src/blog/edge.js) put into the page, so the browser's FIRST render equals the server HTML.
import { DATA_SCRIPT_ID } from './constants.js';

/** Small JSON describing the server-rendered view (slug, title, ...). null when the page was not server-rendered. */
export function readEmbedded() {
  if (typeof document === 'undefined') return null;
  try { const el = document.getElementById(DATA_SCRIPT_ID); return el ? JSON.parse(el.textContent) : null; } catch { return null; }
}
/** innerHTML of a server-rendered region, or null (during the build-time render there is no document). */
export function regionHtml(id) {
  return typeof document === 'undefined' ? null : (document.getElementById(id)?.innerHTML ?? null);
}
