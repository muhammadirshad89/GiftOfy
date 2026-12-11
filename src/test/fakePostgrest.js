// Test double for the database as the EDGE sees it (PostgREST over HTTP with the public anon key).
// It applies the same visibility rule as the real row-level-security policy (anon sees published, already-dated posts
// only), interprets the filters the edge sends, and records every request so tests can assert what was asked for.
export const SUPABASE_URL = 'https://abc.supabase.co';
export const ANON_KEY = 'anon-test-key';

export function fakePostgrest(posts, { down = false, throwNetwork = false, now = Date.now() } = {}) {
  const requests = [];
  const visible = () => posts.filter((p) => p.status === 'published' && p.published_at && Date.parse(p.published_at) <= now);
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    requests.push({ url: url.toString(), path: url.pathname, search: url.search, headers: init.headers || {}, params: url.searchParams });
    if (throwNetwork) throw new Error('network down');
    if (down) return new Response('boom', { status: 500 });
    if ((init.headers?.apikey) !== ANON_KEY) return new Response('{"message":"Invalid API key"}', { status: 401 });
    if (url.pathname === '/rest/v1/rpc/blog_categories') {
      const counts = new Map();
      for (const p of visible()) counts.set(p.category, (counts.get(p.category) || 0) + 1);
      const rows = [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname !== '/rest/v1/blog_posts') return new Response('{}', { status: 404 });
    const sp = url.searchParams;
    let rows = visible();
    for (const [key, value] of sp) {
      const m = /^(eq|neq)\.(.*)$/s.exec(value);
      if (m && ['status', 'slug', 'category'].includes(key)) rows = rows.filter((r) => (m[1] === 'eq' ? r[key] === m[2] : r[key] !== m[2]));
    }
    const or = sp.get('or');
    if (or) {
      const term = (/ilike\.\*(.*?)\*,/s.exec(or) || [])[1] || '';
      rows = rows.filter((r) => `${r.title} ${r.excerpt}`.toLowerCase().includes(term.toLowerCase()));
    }
    rows = [...rows].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
    const total = rows.length;
    const offset = Number(sp.get('offset') || 0);
    const limit = Number(sp.get('limit') || 1000);
    rows = rows.slice(offset, offset + limit);
    const cols = (sp.get('select') || '*').split(',');
    if (!cols.includes('*')) rows = rows.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])));
    const headers = { 'content-type': 'application/json' };
    if (String(init.headers?.Prefer || '').includes('count=exact')) headers['content-range'] = `${rows.length ? offset : '*'}-${offset + rows.length - 1}/${total}`;
    return new Response(JSON.stringify(rows), { status: 200, headers });
  };
  return { fetchImpl, requests };
}
