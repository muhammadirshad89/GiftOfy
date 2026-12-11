// The two dynamic regions of the blog as HTML strings: the article body area and the listing area.
// The edge (middleware) injects these into the pre-rendered shell, and the browser re-creates them with the
// SAME functions for client-side navigation -- so what a crawler sees and what a visitor sees can never diverge.
// Every dynamic value is escaped through esc()/safeUrl(); post content goes through renderDoc() (allow-list).
import { SITE_URL, BRAND } from '../data/siteConfig.js';
import { formatDate } from '../seo/format.js';
import { PAGE_SIZE } from './constants.js';
import { esc, safeUrl } from './html.js';
import { articleLdFor, breadcrumbLdFor, breadcrumbTrail, canonicalOf, listLdFor, postPath } from './jsonld.js';
import { listQuery } from './query.js';
import { readingMinutes, renderDoc } from './render.js';

const day = (iso) => formatDate(String(iso).slice(0, 10));
const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const enc = encodeURIComponent;
const catHref = (c) => `/blog${listQuery({ category: c })}`;

/** Which GiftOfy occasion an article is about, for the closing call to action. First match wins; null = generic. */
const OCCASION_KEYWORDS = [
  ['birthday', 'birthday'], ['anniversar', 'anniversary'], ['engage', 'engagement'], ['wedding', 'wedding'], ['valentine', 'valentines'],
  ['graduat', 'graduation'], ['congrat', 'congrats'], ['thank', 'thanks'], ['gratitude', 'thanks'], ['miss you', 'missyou'],
  ['get well', 'getwell'], ['eid', 'eid'], ['new year', 'newyear'], ['friend', 'friendship'], ['mother', 'mothers'], ['father', 'fathers'], ['baby', 'baby'],
];
export const OCCASION_LABEL = {
  birthday: 'birthday', anniversary: 'anniversary', engagement: 'engagement', wedding: 'wedding', valentines: 'Valentine’s Day', graduation: 'graduation',
  congrats: 'congratulations', thanks: 'thank-you', missyou: 'miss-you', getwell: 'get-well', eid: 'Eid', newyear: 'New Year', friendship: 'friendship', mothers: 'Mother’s Day', fathers: 'Father’s Day', baby: 'new baby',
};
export function occasionFor(post) {
  const hay = ` ${[post.category, ...(post.tags || []), post.title].join(' ').toLowerCase()} `;
  const hit = OCCASION_KEYWORDS.find(([k]) => (k === 'eid' ? /\beid\b/.test(hay) : hay.includes(k)));
  return hit ? hit[1] : null;
}

function cardHtml(p, { featured = false } = {}) {
  const href = postPath(p.slug);
  const img = safeUrl(p.featured_image, { httpsOnly: true });
  const dims = p.image_width && p.image_height ? ` width="${esc(p.image_width)}" height="${esc(p.image_height)}"` : '';
  return `<li class="bp-card${featured ? ' bp-featured' : ''}">${img ? `<a class="bp-card-img" href="${esc(href)}" tabindex="-1" aria-hidden="true"><img src="${esc(img)}" alt="${esc(p.image_alt || '')}" ${featured ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${dims}></a>` : ''}`
    + `<div class="bp-card-body"><p class="bp-cat"><a href="${esc(catHref(p.category))}">${esc(p.category)}</a></p>`
    + `<${featured ? 'h2' : 'h3'}><a href="${esc(href)}">${esc(p.title)}</a></${featured ? 'h2' : 'h3'}>`
    + `<p class="bp-ex">${esc(p.excerpt)}</p>`
    + `<p class="byline">${esc(p.author)} · <time datetime="${esc(String(p.published_at).slice(0, 10))}">${esc(day(p.published_at))}</time></p>`
    + `<a class="bp-more" href="${esc(href)}">Read more<span class="sr"> about ${esc(p.title)}</span> →</a></div></li>`;
}

export function articleHtml({ post, related = [] }) {
  const { html: body, headings, text } = renderDoc(post.content);
  const url = canonicalOf(post);
  const selfUrl = `${SITE_URL}${postPath(post.slug)}`;
  const img = safeUrl(post.featured_image, { httpsOnly: true });
  const toc = headings.length >= 3
    ? `<nav class="toc bp-toc" aria-label="Table of contents"><b>In this article</b><ol>${headings.map((h) => `<li class="l${h.level}"><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join('')}</ol></nav>` : '';
  const updated = post.updated_at && String(post.updated_at).slice(0, 10) > String(post.published_at).slice(0, 10)
    ? ` · Updated <time datetime="${esc(String(post.updated_at).slice(0, 10))}">${esc(day(post.updated_at))}</time>` : '';
  const occ = occasionFor(post);
  const cta = occ
    ? `<aside class="bp-cta" aria-label="Create a wish"><h2>Make it personal</h2><p>Turn these ideas into a real ${esc(OCCASION_LABEL[occ])} wish you can share as a link. Pick a design, add their name and your message — it takes about two minutes, and it’s free.</p><a class="btn" href="/create/${occ}">Create a ${esc(OCCASION_LABEL[occ])} wish</a></aside>`
    : '<aside class="bp-cta" aria-label="Create a wish"><h2>Make it personal</h2><p>Turn your words into a wish someone can open and keep. Choose an occasion and a design, add their name and your message, and share the link. It’s free and takes about two minutes.</p><a class="btn" href="/create">Create a wish</a></aside>';
  const share = `<div class="bp-share"><b>Share</b><ul>`
    + `<li><a href="https://twitter.com/intent/tweet?url=${enc(selfUrl)}&amp;text=${enc(post.title)}" target="_blank" rel="noopener noreferrer">X</a></li>`
    + `<li><a href="https://www.facebook.com/sharer/sharer.php?u=${enc(selfUrl)}" target="_blank" rel="noopener noreferrer">Facebook</a></li>`
    + `<li><a href="https://wa.me/?text=${enc(`${post.title} ${selfUrl}`)}" target="_blank" rel="noopener noreferrer">WhatsApp</a></li>`
    + `<li><a href="https://www.linkedin.com/sharing/share-offsite/?url=${enc(selfUrl)}" target="_blank" rel="noopener noreferrer">LinkedIn</a></li>`
    + `<li><a href="mailto:?subject=${enc(post.title)}&amp;body=${enc(selfUrl)}">Email</a></li>`
    + `<li><button type="button" class="bp-copy" data-copy-link="${esc(selfUrl)}">Copy link</button></li></ul></div>`;
  const tags = post.tags?.length ? `<ul class="bp-tags" aria-label="Tags">${post.tags.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
  const rel = related.length
    ? `<section class="bp-related" aria-labelledby="bp-rel"><h2 id="bp-rel">Related articles</h2><ul class="bp-grid">${related.map((r) => cardHtml(r)).join('')}</ul></section>` : '';

  return ld(articleLdFor(post)) + ld(breadcrumbLdFor(breadcrumbTrail(post)))
    + `<article class="bp" data-slug="${esc(post.slug)}" data-canonical="${esc(url)}">`
    + `<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li><a href="/blog">Blog</a></li><li><span aria-current="page">${esc(post.title)}</span></li></ol></nav>`
    + `<header class="bp-head"><p class="bp-cat"><a href="${esc(catHref(post.category))}">${esc(post.category)}</a></p><h1>${esc(post.title)}</h1><p class="lead bp-lead">${esc(post.excerpt)}</p>`
    + `<p class="byline">By ${esc(post.author)} · <time datetime="${esc(String(post.published_at).slice(0, 10))}">${esc(day(post.published_at))}</time>${updated} · ${readingMinutes(text)} min read</p></header>`
    + (img ? `<figure class="bp-hero"><img src="${esc(img)}" alt="${esc(post.image_alt || post.title)}" fetchpriority="high" decoding="async"${post.image_width && post.image_height ? ` width="${esc(post.image_width)}" height="${esc(post.image_height)}"` : ''}></figure>` : '')
    + toc + `<div class="bp-body">${body}</div>` + tags + cta + share + rel
    + `<p class="bp-back"><a href="/blog">← Back to the ${esc(BRAND)} Blog</a></p></article>`;
}

function pagination({ page, totalPages, params }) {
  if (totalPages <= 1) return '';
  const link = (n, label, extra = '') => `<li><a href="${esc(`/blog${listQuery({ ...params, page: n })}`)}"${extra}>${label}</a></li>`;
  const nums = [];
  for (let n = 1; n <= totalPages; n += 1) {
    if (n === 1 || n === totalPages || Math.abs(n - page) <= 1) nums.push(n);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  return `<nav class="bp-pages" aria-label="Pagination"><ul>${page > 1 ? link(page - 1, '← Previous', ' rel="prev"') : ''}`
    + nums.map((n) => (n === '…' ? '<li aria-hidden="true">…</li>' : n === page ? `<li><span aria-current="page">${n}</span></li>` : link(n, String(n), ` aria-label="Page ${n}"`))).join('')
    + `${page < totalPages ? link(page + 1, 'Next →', ' rel="next"') : ''}</ul></nav>`;
}

/** @param {{posts: object[], categories: {category: string, count: number}[], total: number, params: {q: string, category: string, page: number}}} a */
export function listHtml({ posts, categories = [], total, params }) {
  const { q, category, page } = params;
  const filtered = Boolean(q || category);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showFeatured = page === 1 && !filtered && posts.length > 0;
  const [first, ...rest] = posts;
  const cats = `<nav class="bp-cats" aria-label="Categories"><ul><li><a href="/blog"${!category ? ' aria-current="true"' : ''}>All</a></li>`
    + categories.map((c) => `<li><a href="${esc(catHref(c.category))}"${c.category === category ? ' aria-current="true"' : ''}>${esc(c.category)} <span class="mut">(${esc(c.count)})</span></a></li>`).join('') + '</ul></nav>';
  const search = `<form class="bp-search" method="get" action="/blog" role="search"><label class="sr" for="bp-q">Search articles</label><input id="bp-q" type="search" name="q" value="${esc(q)}" maxlength="60" placeholder="Search articles"${category ? '' : ''}>${category ? `<input type="hidden" name="category" value="${esc(category)}">` : ''}<button class="btn sm" type="submit">Search</button></form>`;
  let results;
  if (posts.length === 0) {
    results = filtered
      ? `<div class="bp-empty"><h2>No articles found</h2><p>Nothing matched${q ? ` “${esc(q)}”` : ''}${category ? ` in ${esc(category)}` : ''}. Try different words, or <a href="/blog">see all articles</a>.</p></div>`
      : '<div class="bp-empty"><h2>No articles yet</h2><p>We’re preparing our first guides. In the meantime, browse the <a href="/guides">GiftOfy guides</a> or <a href="/wishes">wishes and messages</a>, or <a href="/create">create a wish</a>.</p></div>';
  } else {
    results = (showFeatured ? `<section class="bp-latest" aria-labelledby="bp-feat"><h2 class="sr" id="bp-feat">Latest article</h2><ul class="bp-grid bp-one">${cardHtml(first, { featured: true })}</ul></section>` : '')
      + `<section aria-labelledby="bp-all"><h2 id="bp-all">${filtered ? 'Search results' : 'All articles'}</h2><ul class="bp-grid">${(showFeatured ? rest : posts).map((p) => cardHtml(p)).join('')}</ul></section>`;
  }
  const status = `<p class="mut bp-count" role="status">${total === 0 ? '' : `${total} article${total === 1 ? '' : 's'}${filtered ? ' found' : ''}${totalPages > 1 ? ` · page ${page} of ${totalPages}` : ''}`}</p>`;
  // data-key lets the browser confirm that server-rendered HTML in the page belongs to the CURRENT url before reusing it.
  return `<div class="bp-list" data-key="${esc(listQuery(params))}">${ld(listLdFor(posts))}${search}${cats}${status}${results}${pagination({ page, totalPages, params: { q, category } })}</div>`;
}
