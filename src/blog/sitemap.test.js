// @vitest-environment node
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import handler from '../../api/blog-sitemap.js';
import { blogSitemapXml } from './sitemap.js';
import { fakePostgrest, ANON_KEY, SUPABASE_URL } from '../test/fakePostgrest.js';
import { makePost } from './fixtures.js';
import { SITE_URL } from '../data/siteConfig.js';

const env = { url: SUPABASE_URL, key: ANON_KEY };
const parse = (xml) => [...new JSDOM(xml, { contentType: 'text/xml' }).window.document.getElementsByTagName('url')].map((u) => ({ loc: u.getElementsByTagName('loc')[0].textContent, lastmod: u.getElementsByTagName('lastmod')[0].textContent }));

describe('blog sitemap (dynamic)', () => {
  const posts = [
    makePost({ slug: 'live-one', published_at: '2026-11-10T09:00:00Z', updated_at: '2026-11-10T09:00:00Z' }),
    makePost({ slug: 'live-two', published_at: '2026-11-12T09:00:00Z', updated_at: '2026-11-15T10:00:00Z' }),
    makePost({ slug: 'a-draft', status: 'draft', published_at: null }),
    makePost({ slug: 'elsewhere', canonical_url: 'https://example.com/original' }),
    makePost({ slug: 'self-canonical', canonical_url: `${SITE_URL}/blog/self-canonical` }),
    makePost({ slug: 'comes-later', published_at: new Date(Date.now() + 864e5 * 5).toISOString() }),
  ];
  it('is valid XML listing only published, canonical, already-live posts, with absolute URLs and a real lastmod', async () => {
    const xml = await blogSitemapXml({ env, fetchImpl: fakePostgrest(posts).fetchImpl });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const urls = parse(xml);
    expect(urls.map((u) => u.loc).sort()).toEqual([`${SITE_URL}/blog/live-one`, `${SITE_URL}/blog/live-two`, `${SITE_URL}/blog/self-canonical`].sort());
    expect(new Set(urls.map((u) => u.loc)).size).toBe(urls.length);                      // no duplicates
    expect(urls.find((u) => u.loc.endsWith('live-two')).lastmod).toBe('2026-11-15');     // moves forward when a post is edited
    expect(urls.find((u) => u.loc.endsWith('live-one')).lastmod).toBe('2026-11-10');
    for (const u of urls) { expect(u.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(u.loc).not.toMatch(/\/blog\/?$|\?|#/); }
    expect(xml).not.toMatch(/a-draft|comes-later|example\.com/);
  });
  it('an empty blog is still a valid, empty urlset', async () => {
    const xml = await blogSitemapXml({ env, fetchImpl: fakePostgrest([]).fetchImpl });
    expect(parse(xml)).toEqual([]);
    expect(xml).toContain('<urlset');
  });
  it('asks the database only for published posts, read-only, with the public key', async () => {
    const db = fakePostgrest(posts);
    await blogSitemapXml({ env, fetchImpl: db.fetchImpl });
    expect(db.requests).toHaveLength(1);
    expect(db.requests[0].params.getAll('status')).toEqual(['eq.published']);
    expect(db.requests[0].headers.apikey).toBe(ANON_KEY);
  });
});

describe('the /api/blog-sitemap function', () => {
  const run = async (method, fetchImpl, penv = { VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY }) => {
    for (const [k, v] of Object.entries(penv)) vi.stubEnv(k, v);
    vi.stubGlobal('fetch', fetchImpl);
    const res = { statusCode: 0, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
    await handler({ method }, res);
    vi.unstubAllEnvs(); vi.unstubAllGlobals();
    return res;
  };
  it('GET answers 200 application/xml with a short shared cache', async () => {
    const res = await run('GET', fakePostgrest([makePost()]).fetchImpl);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/xml; charset=utf-8');
    expect(res.headers['cache-control']).toMatch(/s-maxage=300/);
    expect(res.body).toContain('/blog/ten-birthday-wishes-that-sound-like-you');
  });
  it('HEAD has no body; other methods are 405', async () => {
    expect((await run('HEAD', fakePostgrest([makePost()]).fetchImpl)).body).toBeUndefined();
    const post = await run('POST', fakePostgrest([]).fetchImpl);
    expect(post.statusCode).toBe(405); expect(post.headers.allow).toBe('GET, HEAD');
  });
  it('a database outage is a 503 with Retry-After and no caching, never an empty sitemap', async () => {
    const res = await run('GET', fakePostgrest([], { down: true }).fetchImpl);
    expect(res.statusCode).toBe(503); expect(res.headers['retry-after']).toBe('300'); expect(res.headers['cache-control']).toBe('no-store');
    const noEnv = await run('GET', fakePostgrest([]).fetchImpl, { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
    expect(noEnv.statusCode).toBe(503);
  });
});

describe('routing and configuration invariants', () => {
  const read = (f) => fs.readFileSync(f, 'utf8');
  it('vercel.json routes /sitemap-blog.xml to the function BEFORE the SPA catch-all (first match wins)', () => {
    const { rewrites } = JSON.parse(read('vercel.json'));
    const blog = rewrites.findIndex((r) => r.source === '/sitemap-blog.xml');
    const spa = rewrites.findIndex((r) => r.source === '/(.*)');
    expect(blog).toBeGreaterThanOrEqual(0); expect(blog).toBeLessThan(spa);
    expect(rewrites[blog].destination).toBe('/api/blog-sitemap');
    expect(fs.existsSync('api/blog-sitemap.js')).toBe(true);
  });
  it('robots.txt advertises both sitemaps and still blocks only /admin', () => {
    const robots = read('public/robots.txt');
    expect(robots).toContain('Sitemap: https://giftofy.vercel.app/sitemap.xml');
    expect(robots).toContain('Sitemap: https://giftofy.vercel.app/sitemap-blog.xml');
    expect([...robots.matchAll(/Disallow:\s*(\S*)/g)].map((m) => m[1])).toEqual(['/admin']);
  });
  it('the middleware matcher lets /api/* functions through untouched but still covers the blog pages', async () => {
    const { config } = await import('../../middleware.js');
    const re = new RegExp(`^${config.matcher}$`); // a close local approximation of how Vercel compiles it; verify on a Preview deployment
    for (const p of ['/api/blog-sitemap', '/sitemap-blog.xml', '/sitemap.xml', '/ads.txt', '/assets/x.js', '/_pre/blog.html']) expect(re.test(p), `${p} must bypass middleware`).toBe(false);
    for (const p of ['/blog', '/blog/some-post', '/admin/blog', '/about', '/']) expect(re.test(p), `${p} must go through middleware`).toBe(true);
  });
  it('the static sitemap lists /blog (the index) but never individual posts or admin pages', () => {
    const urls = [...read('public/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(urls).toContain('https://giftofy.vercel.app/blog');
    expect(urls).toHaveLength(47);                                   // the original 46 + /blog
    expect(urls.filter((u) => /\/blog\/|\/admin/.test(u))).toEqual([]);
  });
  it('no payment, other ad-network or service-role code was introduced by the blog', () => {
    const files = ['src/blog', 'src/services/blogService.js', 'src/pages/BlogListPage.jsx', 'src/pages/BlogPostPage.jsx', 'src/pages/AdminBlogEditorPage.jsx', 'src/pages/AdminBlogListPage.jsx', 'api'];
    const walk = (p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).flatMap((f) => walk(`${p}/${f}`)) : [p]);
    const src = files.flatMap(walk).filter((f) => !f.endsWith('.test.js') && !f.endsWith('.test.jsx') && !f.endsWith('fixtures.js')).map(read).join('\n');
    expect(src).not.toMatch(/stripe|paypal|jazzcash|easypaisa|monetag|adscash|service_role|SERVICE_ROLE/i);
  });
});
