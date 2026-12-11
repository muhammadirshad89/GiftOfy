// In-memory stand-in for the Supabase client, as the BROWSER uses it (public reads + admin writes). It mirrors the rules in
// supabase/migrations/008_blog_posts.sql: visibility (published only, unless admin), writes for admins only, unique slugs,
// "published needs an image", and the published_at/updated_at triggers. (The real policies are verified against a real
// PostgreSQL by supabase/tests/run-blog-rls.sh; this fake lets component tests exercise the same behaviour quickly.)
let state;
export const isConfigured = true;
export const url = 'https://abc.supabase.co';
export function resetBlogDb({ posts = [], admin = false, signedIn = admin, failures = {} } = {}) {
  state = { posts: posts.map((p) => ({ ...p })), admin, signedIn, uploads: [], removed: [], failures, now: Date.now(), calls: [] };
  return state;
}
export const blogDb = () => state;
const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Math.random().toString(16).slice(2)}`);
const err = (code, message = code) => ({ data: null, error: { code, message } });
const visible = (r) => state.admin || (r.status === 'published' && r.published_at && Date.parse(r.published_at) <= state.now);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

class Query {
  constructor() { this.filters = []; this.cols = '*'; this.opts = {}; this.mode = null; this.one = null; this.rng = null; this.lim = null; this.ord = null; }
  select(cols = '*', opts = {}) { this.cols = cols; this.opts = opts; if (!this.mode) this.mode = 'select'; return this; }
  insert(row) { this.mode = 'insert'; this.payload = row; return this; }
  update(row) { this.mode = 'update'; this.payload = row; return this; }
  delete() { this.mode = 'delete'; return this; }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
  neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
  or(expr) { const term = (/ilike\.\*(.*?)\*,/s.exec(expr) || [])[1] || ''; this.filters.push((r) => `${r.title} ${r.excerpt}`.toLowerCase().includes(term.toLowerCase())); return this; }
  order(col, { ascending = true } = {}) { this.ord = [col, ascending]; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  limit(n) { this.lim = n; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  then(res, rej) { return Promise.resolve(this.exec()).then(res, rej); }

  project(rows) {
    if (this.cols === '*') return rows;
    const cols = this.cols.split(',').map((c) => c.trim());
    return rows.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])));
  }
  finish(rows, count) {
    const out = this.project(rows);
    if (this.one === 'single') return out.length === 1 ? { data: out[0], error: null } : err('PGRST116', 'JSON object requested, multiple (or no) rows returned');
    if (this.one === 'maybe') return { data: out[0] ?? null, error: null };
    return { data: out, error: null, count: this.opts.count ? count : null };
  }
  exec() {
    state.calls.push(this.mode);
    const fail = state.failures[this.mode];
    if (fail) return err(fail);
    const match = (r) => this.filters.every((f) => f(r));
    if (this.mode === 'select') {
      let rows = state.posts.filter(visible).filter(match);
      if (this.ord) rows = [...rows].sort((a, b) => (Date.parse(a[this.ord[0]]) - Date.parse(b[this.ord[0]]) || String(a[this.ord[0]]).localeCompare(String(b[this.ord[0]]))) * (this.ord[1] ? 1 : -1));
      const total = rows.length;
      if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
      if (this.lim != null) rows = rows.slice(0, this.lim);
      return this.finish(rows, total);
    }
    if (!state.admin) return this.mode === 'insert' ? err('42501', 'new row violates row-level security policy') : this.finish([], 0);
    if (this.mode === 'delete') { const gone = state.posts.filter(match); state.posts = state.posts.filter((r) => !match(r)); return { data: gone, error: null }; }
    const apply = (row, patch) => {
      const next = { ...row, ...patch };
      if (!SLUG.test(next.slug) || next.slug.length < 3) return { bad: '23514' };
      if (state.posts.some((p) => p !== row && p.slug === next.slug)) return { bad: '23505' };
      if (next.status === 'published' && !next.featured_image) return { bad: '23514' };
      if (next.status === 'published' && !next.published_at) next.published_at = new Date(state.now).toISOString();
      next.updated_at = new Date(state.now).toISOString();
      return { next };
    };
    if (this.mode === 'insert') {
      const base = { id: uuid(), tags: [], author: 'GiftOfy', status: 'draft', published_at: null, created_at: new Date(state.now).toISOString(), featured_image: null, image_alt: null, image_width: null, image_height: null, seo_title: null, meta_description: null, seo_keywords: null, canonical_url: null };
      const r = apply({ __new: true }, { ...base, ...this.payload });
      if (r.bad) return err(r.bad);
      state.posts.push(r.next);
      return this.finish([r.next], 1);
    }
    const targets = state.posts.filter(match);
    const done = [];
    for (const row of targets) {
      const r = apply(row, this.payload);
      if (r.bad) return err(r.bad);
      Object.assign(row, r.next); done.push(row);
    }
    return this.finish(done, done.length);
  }
}

export const supabase = {
  from: (table) => { if (table !== 'blog_posts') throw new Error(`unexpected table ${table}`); return new Query(); },
  rpc: async (name) => {
    if (name === 'is_admin') return { data: state.admin, error: null };
    if (name === 'blog_categories') {
      const counts = new Map();
      for (const p of state.posts.filter((r) => r.status === 'published' && visible(r))) counts.set(p.category, (counts.get(p.category) || 0) + 1);
      return { data: [...counts].map(([category, count]) => ({ category, count })), error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  },
  auth: {
    getSession: async () => ({ data: { session: state.signedIn ? { user: { id: 'user-1' } } : null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => {}, signInWithPassword: async () => ({ error: null }),
  },
  storage: {
    from: (bucket) => ({
      upload: async (path, blob, opts) => {
        if (!state.admin) return err('42501', 'new row violates row-level security policy');
        if (state.failures.upload) return err(state.failures.upload);
        state.uploads.push({ bucket, path, type: opts?.contentType, size: blob?.size }); return { data: { path }, error: null };
      },
      getPublicUrl: (path) => ({ data: { publicUrl: `https://abc.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
      remove: async (paths) => { state.removed.push(...paths); return { data: [], error: null }; },
    }),
  },
};
