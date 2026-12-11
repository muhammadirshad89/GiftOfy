import { describe, expect, it } from 'vitest';
import { OCC } from '../data/content.js';
import { articleHtml, listHtml, occasionFor, OCCASION_LABEL } from './articleHtml.js';
import { articleLdFor, breadcrumbLdFor, breadcrumbTrail, seoForPost, canonicalOf } from './jsonld.js';
import { listQuery, pageRange, parseListParams, pickRelated, sanitizeSearch } from './query.js';
import { normalizeTags, validatePost } from './validate.js';
import { doc, h, makeCards, makePost, p, t } from './fixtures.js';

const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1].replace(/\\u003c/g, '<')));

describe('articleHtml', () => {
  const html = articleHtml({ post: makePost(), related: makeCards(2) });
  it('has exactly one H1 (the title), semantic structure, breadcrumb, TOC, share, CTA and related posts', () => {
    expect((html.match(/<h1/g) || []).length).toBe(1);
    expect(html).toContain('<h1>Ten Birthday Wishes That Sound You'.slice(0, 20));
    expect(html).toMatch(/<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="\/">Home<\/a><\/li><li><a href="\/blog">Blog<\/a><\/li><li><span aria-current="page">/);
    expect(html).toContain('aria-label="Table of contents"');
    expect(html).toContain('href="#start-with-one-true-detail"');
    expect(html).toContain('data-copy-link="https://giftofy.vercel.app/blog/ten-birthday-wishes-that-sound-like-you"');
    expect(html).toContain('Related articles');
    expect(html).toContain('<time datetime="2026-11-10">10 November 2026</time>');
    expect(html).toMatch(/\d+ min read/);
    expect(html).toContain('href="/create/birthday"');
  });
  it('hero image is eager/high-priority with dimensions (no layout shift); card images are lazy', () => {
    expect(html).toContain('fetchpriority="high"');
    expect(html).toContain('width="1200" height="630"');
    expect(html).toMatch(/class="bp-card-img"[^>]*><img[^>]*loading="lazy"/);
  });
  it('alt text falls back to the title; "Updated" only appears when updated after publishing', () => {
    expect(articleHtml({ post: makePost({ image_alt: null }) })).toContain(`alt="Ten Birthday Wishes That Sound Like You"`);
    expect(html).not.toContain('Updated');
    expect(articleHtml({ post: makePost({ updated_at: '2026-11-15T09:00:00.000Z' }) })).toContain('Updated <time datetime="2026-11-15">15 November 2026</time>');
  });
  it('no TOC for short articles; generic CTA when the topic is unclear', () => {
    const small = articleHtml({ post: makePost({ category: 'Writing tips', tags: [], title: 'How to write well', content: doc(h(2, 'One'), p(t('x'))) }) });
    expect(small).not.toContain('Table of contents');
    expect(small).toContain('href="/create"');
    expect(small).not.toContain('href="/create/');
  });
  it('escapes EVERY dynamic field (XSS): verified by PARSING the output, not by text matching', () => {
    const evil = '"><img src=x onerror=alert(1)><script>alert(1)</script>';
    const out = articleHtml({ post: makePost({ title: evil, excerpt: evil + 'x'.repeat(30), category: evil, author: evil, tags: [evil], image_alt: evil, featured_image: 'javascript:alert(1)' }), related: makeCards(1, { title: evil, category: evil, excerpt: evil, author: evil, featured_image: 'data:text/html,x' }) });
    const dom = new DOMParser().parseFromString(`<body>${out}</body>`, 'text/html');
    const attrNames = [...dom.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.name));
    expect(attrNames.filter((n) => n.startsWith('on'))).toEqual([]);                       // no event-handler attribute anywhere
    expect([...dom.querySelectorAll('script')].map((s) => s.type)).toEqual(['application/ld+json', 'application/ld+json']); // only the two JSON-LD blocks
    for (const img of dom.querySelectorAll('img')) expect(img.getAttribute('src')).toMatch(/^https:\/\//); // unsafe image URLs are dropped
    for (const a of dom.querySelectorAll('a[href]')) expect(a.getAttribute('href')).not.toMatch(/^(javascript|data):/i);
    expect(dom.querySelectorAll('h1')).toHaveLength(1);
    expect(dom.querySelector('h1').textContent).toBe(evil);                                 // shown as text, not interpreted
    for (const m of out.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) expect(m[1]).not.toContain('<'); // JSON-LD holds no raw "<"
  });
  it('JSON-LD cannot be broken out of by "</script>" in the title', () => {
    const out = articleHtml({ post: makePost({ title: 'Evil </script><script>alert(1)</script> title' }) });
    expect(out).not.toMatch(/<\/script><script>alert/);
    expect(ldBlocks(out)[0].headline).toContain('</script>');
  });
  it('every CTA occasion exists in the product, and keyword matching is sane', () => {
    const ids = OCC.map((o) => o.id);
    for (const id of Object.keys(OCCASION_LABEL)) expect(ids, id).toContain(id);
    expect(occasionFor({ category: 'Festivals & Eid', tags: [], title: 'x' })).toBe('eid');
    expect(occasionFor({ category: 'Writing tips', tags: [], title: 'Why steady beats dramatic' })).toBeNull(); // "eid" inside a word must not match
    expect(occasionFor({ category: 'Weddings', tags: [], title: 'x' })).toBe('wedding');
  });
});

describe('structured data and SEO values', () => {
  const post = makePost({ author: 'GiftOfy' });
  it('Article JSON-LD is complete and uses real brand details', () => {
    const a = articleLdFor(post);
    expect(a['@type']).toBe('Article');
    expect(a.headline).toBe(post.title);
    expect(a.image).toEqual([post.featured_image]);
    expect(a.datePublished).toBe('2026-11-10T09:00:00.000Z');
    expect(a.publisher).toMatchObject({ '@type': 'Organization', name: 'GiftOfy', logo: { url: 'https://giftofy.vercel.app/logo-512.png' } });
    expect(a.author).toMatchObject({ '@type': 'Organization', name: 'GiftOfy' });
    expect(a.mainEntityOfPage['@id']).toBe('https://giftofy.vercel.app/blog/ten-birthday-wishes-that-sound-like-you');
    expect(a.wordCount).toBeGreaterThan(200);
    expect(articleLdFor(makePost({ author: 'Amina Khan' })).author).toEqual({ '@type': 'Person', name: 'Amina Khan' });
  });
  it('BreadcrumbList has absolute URLs and 1-based positions', () => {
    const b = breadcrumbLdFor(breadcrumbTrail(post));
    expect(b.itemListElement.map((i) => [i.position, i.item])).toEqual([[1, 'https://giftofy.vercel.app/'], [2, 'https://giftofy.vercel.app/blog'], [3, 'https://giftofy.vercel.app/blog/ten-birthday-wishes-that-sound-like-you']]);
  });
  it('SEO values: unique title/description from the post, brand suffix, clipped description, canonical override', () => {
    const s = seoForPost(makePost({ seo_title: 'Custom title', meta_description: 'Custom description for search.' }));
    expect(s).toMatchObject({ title: 'Custom title · GiftOfy', description: 'Custom description for search.', robots: 'index,follow,max-image-preview:large' });
    expect(seoForPost(makePost()).description).toBe(makePost().excerpt);
    expect(seoForPost(makePost({ excerpt: 'word '.repeat(80) })).description.length).toBeLessThanOrEqual(171);
    expect(canonicalOf(makePost({ canonical_url: 'https://example.com/original' }))).toBe('https://example.com/original');
    expect(canonicalOf(makePost())).toBe('https://giftofy.vercel.app/blog/ten-birthday-wishes-that-sound-like-you');
  });
});

describe('listHtml', () => {
  const categories = [{ category: 'Birthday ideas', count: 3 }, { category: 'Weddings', count: 2 }];
  it('page 1 shows one featured post, the rest in the grid, categories, search, no pagination when it fits', () => {
    const html = listHtml({ posts: makeCards(4), categories, total: 4, params: { q: '', category: '', page: 1 } });
    expect((html.match(/bp-featured/g) || []).length).toBe(1);
    expect((html.match(/<li class="bp-card/g) || []).length).toBe(4);
    expect(html).toContain('role="search"');
    expect(html).toContain('href="/blog?category=Birthday+ideas"');
    expect(html).not.toContain('aria-label="Pagination"');
  });
  it('filters and later pages have no featured card; pagination links keep the filters', () => {
    const html = listHtml({ posts: makeCards(9), categories, total: 40, params: { q: '', category: 'Weddings', page: 2 } });
    expect(html).not.toContain('bp-featured');
    expect(html).toContain('rel="prev"'); expect(html).toContain('rel="next"');
    expect(html).toContain('href="/blog?category=Weddings&amp;page=3"');
    expect(html).toContain('aria-current="page">2<');
  });
  it('empty states: nothing published yet vs. no search match', () => {
    expect(listHtml({ posts: [], categories: [], total: 0, params: { q: '', category: '', page: 1 } })).toContain('No articles yet');
    const none = listHtml({ posts: [], categories, total: 0, params: { q: 'zzz', category: '', page: 1 } });
    expect(none).toContain('No articles found'); expect(none).toContain('“zzz”');
  });
  it('escapes the search term and category echoed back into the page', () => {
    const html = listHtml({ posts: [], categories: [], total: 0, params: { q: '"><script>alert(1)</script>', category: '<b>x</b>', page: 1 } });
    expect(html).not.toMatch(/<script>alert|<b>x/);
  });
});

describe('query helpers', () => {
  it('sanitizeSearch strips every PostgREST/LIKE metacharacter', () => {
    expect(sanitizeSearch('a,b)(c*d%e_f"g\\h:i')).toBe('a b c d e f g h i');
    expect(sanitizeSearch('x'.repeat(500)).length).toBe(60);
    expect(sanitizeSearch("Mom's birthday-ideas")).toBe("Mom's birthday-ideas");
  });
  it('parseListParams clamps page, trims category and builds stable query strings', () => {
    expect(parseListParams(new URLSearchParams('page=-4&q=hi&category= Weddings '))).toEqual({ q: 'hi', category: 'Weddings', page: 1 });
    expect(parseListParams(new URLSearchParams('page=99999')).page).toBe(500);
    expect(parseListParams(new URLSearchParams('page=abc')).page).toBe(1);
    expect(listQuery({ q: '', category: 'A b', page: 1 })).toBe('?category=A+b');
    expect(listQuery({ page: 3 })).toBe('?page=3');
    expect(listQuery({})).toBe('');
    expect(pageRange(1)).toEqual([0, 8]); expect(pageRange(3)).toEqual([18, 26]);
  });
  it('pickRelated prefers the same category, excludes the post itself and caps at n', () => {
    const post = makePost({ slug: 'self', category: 'Weddings' });
    const cands = [...makeCards(6), post];
    const r = pickRelated(post, cands, 3);
    expect(r).toHaveLength(3);
    expect(r.every((c) => c.slug !== 'self')).toBe(true);
    expect(r[0].category).toBe('Weddings');
  });
});

describe('validatePost', () => {
  const good = () => makePost();
  it('accepts a complete post for draft and publish', () => {
    expect(validatePost(good()).ok).toBe(true);
    expect(validatePost(good(), { publish: true }).ok).toBe(true);
  });
  it('field rules: lengths, slug format, https-only images/canonical, tag limits', () => {
    const r = validatePost(good() && { ...good(), title: 'abc', slug: 'Bad Slug', excerpt: 'short', category: '', seo_title: 'x'.repeat(71), meta_description: 'x'.repeat(171), featured_image: 'http://x.com/a.png', canonical_url: 'not a url', tags: Array.from({ length: 13 }, (_, i) => `t${i}`) });
    expect(Object.keys(r.errors).sort()).toEqual(['canonical_url', 'category', 'excerpt', 'featured_image', 'meta_description', 'seo_title', 'slug', 'tags', 'title']);
    expect(validatePost({ ...good(), canonical_url: 'https://example.com/x' }).ok).toBe(true);
  });
  it('publish needs an image and body; drafts do not', () => {
    const noImg = { ...good(), featured_image: null };
    expect(validatePost(noImg).ok).toBe(true);
    expect(validatePost(noImg, { publish: true }).errors.featured_image).toMatch(/featured image/i);
    const empty = { ...good(), content: doc(p()) };
    expect(validatePost(empty).ok).toBe(true);
    expect(validatePost(empty, { publish: true }).errors.content).toMatch(/Write the article/);
  });
  it('warns (without blocking) about thin content, missing alt text/meta description, and converts body H1 to H2', () => {
    const r = validatePost({ ...good(), content: doc(h(1, 'Big'), p(t('short body'))), image_alt: null }, { publish: true });
    expect(r.ok).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/words/); expect(r.warnings.join(' ')).toMatch(/alt text/); expect(r.warnings.join(' ')).toMatch(/meta description/); expect(r.warnings.join(' ')).toMatch(/H2/);
    expect(r.h1Converted).toBe(true);
    expect(JSON.stringify(r.clean.content)).not.toContain('"level":1');
  });
  it('normalizes tags (trim, dedupe case-insensitively, drop empties) and defaults the author', () => {
    expect(normalizeTags(' a, B ,a,, b ,c  d')).toEqual(['a', 'B', 'c d']);
    expect(validatePost({ ...good(), author: '  ' }).clean.author).toBe('GiftOfy');
  });
});
