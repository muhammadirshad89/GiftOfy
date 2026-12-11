// List/search parameters shared by the client service and the edge handler, so both interpret a URL identically.
import { LIMITS, PAGE_SIZE } from './constants.js';

/** Keeps letters, numbers, spaces, apostrophes and hyphens only: nothing that means anything to PostgREST filters or LIKE patterns. */
export function sanitizeSearch(q) {
  return String(q ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.query);
}

/** @param {URLSearchParams|Record<string,string>} sp */
export function parseListParams(sp) {
  const get = (k) => (typeof sp.get === 'function' ? sp.get(k) : sp[k]) ?? '';
  const page = Number.parseInt(get('page'), 10);
  return {
    q: sanitizeSearch(get('q')),
    category: String(get('category')).replace(/[\u0000-\u001f]/g, '').trim().slice(0, LIMITS.category[1]),
    page: Number.isFinite(page) ? Math.min(500, Math.max(1, page)) : 1,
  };
}

/** Canonical query string for a params object (stable order, defaults omitted). */
export function listQuery({ q = '', category = '', page = 1 } = {}) {
  const sp = new URLSearchParams();
  if (q) sp.set('q', q);
  if (category) sp.set('category', category);
  if (page > 1) sp.set('page', String(page));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const pageRange = (page, size = PAGE_SIZE) => [(page - 1) * size, page * size - 1];

/** Up to n related posts: same category first (newest first), then the newest others. Never includes the post itself. */
export function pickRelated(post, candidates, n = 3) {
  const others = candidates.filter((c) => c.slug !== post.slug);
  const same = others.filter((c) => c.category === post.category);
  return [...same, ...others.filter((c) => c.category !== post.category)].slice(0, n);
}
