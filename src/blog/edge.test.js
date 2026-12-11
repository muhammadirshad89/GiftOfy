// @vitest-environment node
// The dynamic blog pages, exercised through the REAL middleware.js with the REAL build-time templates (rendered by the same
// pipeline as `npm run build`) against a fake database that applies the real visibility rule. This is what a crawler that
// does not run JavaScript receives.
import fs from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import middleware from '../../middleware.js';
import { loadRenderer } from '../../scripts/prerender-lib.mjs';
import { applySeo } from '../seo/applySeo.js';
import { seoForPath, ROBOTS_NOINDEX } from '../seo/routes.js';
import { fakePostgrest, ANON_KEY, SUPABASE_URL } from '../test/fakePostgrest.js';
import { ARTICLE_MARKER, CARD_COLUMNS, FULL_COLUMNS, LIST_MARKER, TEMPLATE_SLUG } from './constants.js';
import { pickRelated } from './query.js';
import { makeCards, makePost, doc, h, p, t } from './fixtures.js';
import { articleHtml } from './articleHtml.js';

const SITE = 'https://giftofy.vercel.app';
const MOUNT = '<div id="root"></div>';
let shell; let pages; // pages: pathname -> html served by the "static file" layer

beforeAll(async () => {
  const render = await loadRenderer(process.cwd());
  shell = fs.readFileSync('index.html', 'utf8').replace(/\r\n/g, '\n');
  const wrap = (body) => shell.replace(MOUNT, () => `<div id="root" data-prerendered="1">${body}</div>`);
  const listBody = await render('/blog');
  const articleBody = await render(`/blog/${TEMPLATE_SLUG}`);
  pages = {
    '/index.html': shell,
    '/_pre/blog.html': applySeo(wrap(listBody), seoForPath('/blog'), `${SITE}/blog`),
    '/_pre/_blog-article.html': applySeo(wrap(articleBody), { ...seoForPath('/blog'), robots: ROBOTS_NOINDEX }, `${SITE}/blog`),
  };
}, 60000);

let db;
function setup(posts, opts) {
  db = fakePostgrest(posts, opts);
  vi.stubEnv('VITE_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', ANON_KEY);
  vi.stubGlobal('fetch', async (input, init) => {
    const u = new URL(String(input));
    if (u.origin === SUPABASE_URL) return db.fetchImpl(input, init);
    return u.pathname in pages ? new Response(pages[u.pathname], { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('nf', { status: 404 });
  });
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const get = (path) => middleware(new Request(`${SITE}${path}`));
const tag = (html, re) => html.match(re)?.[1];
const robots = (html) => tag(html, /<meta name="robots" content="(.*?)">/);
const ld = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1].replace(/\\u003c/g, '<')));

const PUBLISHED = makePost();
const DRAFT = makePost({ id: 'd', slug: 'my-secret-draft', title: 'My secret draft post', status: 'draft', published_at: null });
const OTHERS = makeCards(4);

describe('GET /blog/:slug — published article', () => {
  it('returns 200 with the article body, the post’s own head tags and structured data in the raw HTML', async () => {
    setup([PUBLISHED, DRAFT, ...OTHERS]);
    const res = await get(`/blog/${PUBLISHED.slug}`);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('data-prerendered="1"');                                   // hydration flag survives
    expect((html.match(/<h1[ >]/g) || []).length).toBe(1);
    expect(html).toMatch(/<h1>Ten Birthday Wishes That Sound Like You<\/h1>/);
    expect(html).toContain('Start with one true detail');                              // a heading from the body
    expect(html).toContain('<header');                                                 // site chrome from the template
    expect(html).toContain('<footer');
    expect((html.match(/<title>/g) || []).length).toBe(1);
    expect(tag(html, /<title>(.*?)<\/title>/)).toBe('Ten Birthday Wishes That Sound Like You · GiftOfy');
    expect(tag(html, /<meta name="description" content="(.*?)">/)).toBe(PUBLISHED.excerpt);
    expect(tag(html, /<link rel="canonical" href="(.*?)">/)).toBe(`${SITE}/blog/${PUBLISHED.slug}`);
    expect(tag(html, /<meta property="og:url" content="(.*?)">/)).toBe(`${SITE}/blog/${PUBLISHED.slug}`);
    expect(tag(html, /<meta property="og:type" content="(.*?)">/)).toBe('article');
    expect(tag(html, /<meta property="og:image" content="(.*?)">/)).toBe(PUBLISHED.featured_image);
    expect(tag(html, /<meta name="twitter:image" content="(.*?)">/)).toBe(PUBLISHED.featured_image);
    expect(robots(html)).toBe('index,follow,max-image-preview:large');
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=60/);
  });
  it('contains Article, BreadcrumbList (plus the sitewide Organization/WebSite) JSON-LD with real values', async () => {
    setup([PUBLISHED, ...OTHERS]);
    const types = ld(await (await get(`/blog/${PUBLISHED.slug}`)).text()).map((b) => b['@type']);
    expect(types).toEqual(expect.arrayContaining(['Article', 'BreadcrumbList', 'Organization', 'WebSite']));
    expect(types.filter((x) => x === 'Article')).toHaveLength(1);
  });
  it('keeps AdSense exactly once, removes Chatzy, and places the region where the client will hydrate', async () => {
    setup([PUBLISHED]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    expect((html.match(/ca-pub-6145547842489065/g) || []).length).toBe(1);
    expect(html.toLowerCase()).not.toContain('chatzy');
    expect(html).not.toContain('chatzy-kb-store');
    expect(html).toMatch(/<div id="blog-article-root">.*<article class="bp" data-slug="ten-birthday-wishes-that-sound-like-you"/s);
    expect(html).not.toContain(ARTICLE_MARKER);
    expect(html).toContain('id="blog-data"');
  });
  it('the injected region is byte-identical to what the browser builds for the same data (server == client)', async () => {
    setup([PUBLISHED, ...OTHERS]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    const pick = (row, cols) => Object.fromEntries(cols.split(',').map((c) => [c, row[c]]));
    const dbPost = pick(PUBLISHED, FULL_COLUMNS);
    const recent = [...OTHERS].sort((x, y) => Date.parse(y.published_at) - Date.parse(x.published_at)).slice(0, 12).map((r) => pick(r, CARD_COLUMNS));
    const expected = articleHtml({ post: dbPost, related: pickRelated(dbPost, recent, 3) });
    expect(html).toContain(`<div id="blog-article-root">${expected}</div>`);        // exact, full-region equality
  });
  it('a canonical override set by the editor is used for canonical and og:url', async () => {
    setup([makePost({ canonical_url: 'https://example.com/original-article' })]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    expect(tag(html, /<link rel="canonical" href="(.*?)">/)).toBe('https://example.com/original-article');
  });
  it('custom SEO title and meta description win over the title and excerpt', async () => {
    setup([makePost({ seo_title: 'Birthday wishes that sound like you', meta_description: 'A short custom description for search results.' })]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    expect(tag(html, /<title>(.*?)<\/title>/)).toBe('Birthday wishes that sound like you · GiftOfy');
    expect(tag(html, /<meta name="description" content="(.*?)">/)).toBe('A short custom description for search results.');
    expect(tag(html, /<meta property="og:description" content="(.*?)">/)).toBe('A short custom description for search results.');
  });
});

describe('GET /blog/:slug — security of dynamic content', () => {
  it('a hostile title cannot break out of <title>, attributes, or the page (verified by parsing)', async () => {
    const evil = '</title><script>alert(1)</script><img src=x onerror=alert(2)>';
    setup([makePost({ title: evil + ' padding', seo_title: null, excerpt: `${evil} and a long enough excerpt`, author: evil, category: evil, tags: [evil], image_alt: evil })]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(tag(html, /<title>(.*?)<\/title>/)).toContain('&lt;/title&gt;&lt;script&gt;');
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM(html).window.document;
    expect([...dom.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => n.startsWith('on'))).toEqual([]);
    const scripts = [...dom.querySelectorAll('script')].map((s) => s.type || 'text/javascript');
    expect(scripts.filter((s) => s === 'text/javascript').length).toBeLessThanOrEqual(2); // module entry + AdSense only (from the template)
    expect(dom.querySelector('h1').textContent).toContain('<script>alert(1)</script>');
    expect(html).not.toMatch(/<script>alert\(1\)/);
  });
  it('the embedded data script cannot be closed early by "</script>" in a title', async () => {
    setup([makePost({ title: 'Evil </script><script>alert(1)</script> title' })]);
    const html = await (await get(`/blog/${PUBLISHED.slug}`)).text();
    const data = html.match(/<script type="application\/json" id="blog-data">(.*?)<\/script>/s)[1];
    expect(data).not.toContain('<');
    expect(JSON.parse(data).title).toContain('</script>');
  });
});

describe('GET /blog/:slug — draft protection and 404s', () => {
  const expect404 = async (path) => {
    const res = await get(path);
    const html = await res.text();
    expect(res.status, path).toBe(404);
    expect(robots(html), path).toBe('noindex,nofollow');
    expect(html).not.toContain('Ten Birthday Wishes That Sound Like You');
    return html;
  };
  it('a draft is a 404 even though it exists, and no draft data is ever sent to the client', async () => {
    setup([PUBLISHED, DRAFT]);
    const html = await expect404('/blog/my-secret-draft');
    expect(html).not.toContain('My secret draft post');
  });
  it('unknown, unpublished (reverted to draft) and deleted posts are 404', async () => {
    setup([PUBLISHED, { ...PUBLISHED, slug: 'was-published-once', status: 'draft' }]);
    await expect404('/blog/does-not-exist');
    await expect404('/blog/was-published-once');
    setup([]);
    await expect404(`/blog/${PUBLISHED.slug}`);
  });
  it('a future-dated post is not visible yet (same rule as the database policy)', async () => {
    setup([makePost({ slug: 'comes-next-week', published_at: new Date(Date.now() + 7 * 864e5).toISOString() })]);
    await expect404('/blog/comes-next-week');
  });
  it('invalid slugs and extra path segments are 404 without ever querying the database', async () => {
    setup([PUBLISHED]);
    for (const path of ['/blog/Bad_Slug', '/blog/UPPER', '/blog/a%20b', '/blog/_article', '/blog/a/b', '/blog/..%2Fetc']) await expect404(path);
    expect(db.requests).toHaveLength(0);
  });
});

describe('database unavailable: 503, never a false 404 and never an indexable empty page', () => {
  for (const [name, opts] of [['HTTP 500', { down: true }], ['network failure', { throwNetwork: true }]]) {
    it(`article and list answer 503 on ${name}`, async () => {
      setup([PUBLISHED], opts);
      for (const path of [`/blog/${PUBLISHED.slug}`, '/blog']) {
        const res = await get(path);
        const html = await res.text();
        expect(res.status, path).toBe(503);
        expect(res.headers.get('retry-after'), path).toBe('120');
        expect(res.headers.get('cache-control'), path).toBe('no-store');
        expect(robots(html), path).toBe('noindex,nofollow');
      }
    });
  }
  it('missing configuration is a 503 too (loud, not a silent soft-404)', async () => {
    setup([PUBLISHED]);
    vi.stubEnv('VITE_SUPABASE_URL', ''); vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    expect((await get(`/blog/${PUBLISHED.slug}`)).status).toBe(503);
  });
});

describe('GET /blog — listing', () => {
  const POSTS = [PUBLISHED, ...makeCards(12)];
  it('is 200 with a featured post, cards, categories, search, pagination and structured data in the raw HTML', async () => {
    setup(POSTS);
    const res = await get('/blog');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect((html.match(/<h1[ >]/g) || []).length).toBe(1);
    expect(html).toMatch(/<h1>GiftOfy Blog<\/h1>/);
    expect(html).toContain('data-prerendered="1"');
    expect(html).not.toContain(LIST_MARKER);
    expect(html).toContain('bp-featured');
    expect((html.match(/<li class="bp-card/g) || []).length).toBe(9);
    expect(html).toContain('role="search"');
    expect(html).toContain('aria-label="Pagination"');
    expect(html).toContain('href="/blog?page=2"');
    expect(ld(html).map((b) => b['@type'])).toEqual(expect.arrayContaining(['Blog', 'BreadcrumbList']));
    expect(robots(html)).toBe('index,follow,max-image-preview:large');
    expect(tag(html, /<link rel="canonical" href="(.*?)">/)).toBe(`${SITE}/blog`);
    expect(tag(html, /<title>(.*?)<\/title>/)).toBe('GiftOfy Blog: Wish Ideas and Writing Advice');
  });
  it('category and page variants get their own canonical and title; search results are noindex and never cached', async () => {
    setup(POSTS);
    const cat = await (await get('/blog?category=Weddings')).text();
    expect(tag(cat, /<link rel="canonical" href="(.*?)">/)).toBe(`${SITE}/blog?category=Weddings`);
    expect(tag(cat, /<title>(.*?)<\/title>/)).toBe('Weddings articles · GiftOfy Blog');
    const page2 = await get('/blog?page=2');
    const p2 = await page2.text();
    expect(tag(p2, /<link rel="canonical" href="(.*?)">/)).toBe(`${SITE}/blog?page=2`);
    expect(tag(p2, /<title>(.*?)<\/title>/)).toContain('(page 2)');
    expect(p2).not.toContain('bp-featured');
    const search = await get('/blog?q=Post%20number%203');
    const s = await search.text();
    expect(robots(s)).toBe('noindex,follow');
    expect(search.headers.get('cache-control')).toBe('no-store');
    expect(tag(s, /<link rel="canonical" href="(.*?)">/)).toBe(`${SITE}/blog`);
    expect(s).toContain('Post number 3');
  });
  it('a page number past the end is a real 404; an empty blog is a friendly 200', async () => {
    setup(POSTS);
    expect((await get('/blog?page=99')).status).toBe(404);
    setup([]);
    const res = await get('/blog');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('No articles yet');
  });
  it('drafts never appear in the listing', async () => {
    setup([PUBLISHED, DRAFT]);
    const html = await (await get('/blog')).text();
    expect(html).toContain('Ten Birthday Wishes');
    expect(html).not.toContain('My secret draft post');
  });
  it('hostile search and category values cannot change the database query', async () => {
    setup(POSTS);
    await get(`/blog?q=${encodeURIComponent('x,title.eq.a),or(id.neq.0')}&category=${encodeURIComponent('A&status=eq.draft')}`);
    const q = db.requests.find((r) => r.path === '/rest/v1/blog_posts');
    expect(q.params.get('or')).toBe('(title.ilike.*x title eq a or id neq 0*,excerpt.ilike.*x title eq a or id neq 0*)');
    expect(q.params.getAll('status')).toEqual(['eq.published']);   // the injected "&status=eq.draft" stayed inside the category value
    expect(q.params.get('category')).toBe('eq.A&status=eq.draft');
  });
});

describe('what the edge asks the database for', () => {
  it('every post query filters status=published, uses only the public anon key, and is read-only', async () => {
    setup([PUBLISHED, ...OTHERS]);
    await get(`/blog/${PUBLISHED.slug}`); await get('/blog'); await get('/blog?category=Weddings');
    const postQueries = db.requests.filter((r) => r.path === '/rest/v1/blog_posts');
    expect(postQueries.length).toBeGreaterThanOrEqual(4);
    for (const r of postQueries) { expect(r.params.getAll('status')).toEqual(['eq.published']); expect(r.params.get('select')).not.toMatch(/\*|status|created_at/); }
    for (const r of db.requests) { expect(r.headers.apikey).toBe(ANON_KEY); expect(r.headers.Authorization).toBe(`Bearer ${ANON_KEY}`); }
  });
});

describe('the rest of the site is untouched by the blog', () => {
  it('other routes do not touch the blog code or the database', async () => {
    setup([PUBLISHED]);
    for (const [path, status] of [['/', 200], ['/about', 200], ['/birthday-wishes', 200], ['/wish/abc12345', 200], ['/admin', 200], ['/admin/blog', 200], ['/admin/blog/new', 200], ['/admin/blog/3f2c1a9e-0000-4000-8000-000000000001', 200], ['/admin/unknown-area', 404], ['/nope', 404]]) {
      expect((await get(path)).status, path).toBe(status);
    }
    expect(db.requests).toHaveLength(0);
  });
  it('the admin blog screens are private pages: HTTP 200 (they are real) but noindex,nofollow', async () => {
    setup([]);
    for (const path of ['/admin/blog', '/admin/blog/new', '/admin/blog/3f2c1a9e-0000-4000-8000-000000000001']) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(robots(await res.text()), path).toBe('noindex,nofollow');
    }
    expect(db.requests).toHaveLength(0);                       // private screens never trigger a database lookup at the edge
  });
});
