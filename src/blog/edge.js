// Server-side rendering of the dynamic blog pages, run inside the Vercel edge middleware.
// Posts are created at any time by the admin, so (unlike the other public pages) they cannot be pre-rendered at build
// time -- and the build deliberately never talks to the database. Instead, for /blog and /blog/:slug the middleware:
//   1. asks Supabase (public anon key; row-level security means only PUBLISHED posts are visible),
//   2. fills the build-time template (dist/_pre/blog.html, dist/_pre/_blog-article.html) with the article/list markup
//      produced by the SAME functions the browser uses, plus the post's own title/description/canonical/Open Graph,
//   3. answers with the right status: 200, 404 (missing, draft or deleted) or 503 (database unavailable: retry later,
//      never a false 404 and never an indexable empty page).
import { applySeo } from '../seo/applySeo.js';
import { DEFAULT_DESC, DEFAULT_SOCIAL_DESC, ROBOTS_INDEX, ROBOTS_NOINDEX, seoForPath } from '../seo/routes.js';
import { SITE_URL } from '../data/siteConfig.js';
import { articleHtml, listHtml } from './articleHtml.js';
import { ARTICLE_MARKER, ARTICLE_ROOT_ID, CARD_COLUMNS, DATA_SCRIPT_ID, FULL_COLUMNS, LIST_MARKER, PAGE_SIZE } from './constants.js';
import { canonicalOf, seoForPost } from './jsonld.js';
import { listQuery, parseListParams, pickRelated } from './query.js';
import { isValidSlug } from './slug.js';
import { restGet, SupabaseUnavailable } from './supabaseRest.js';

export const isBlogPath = (p) => p === '/blog' || /^\/blog\/[^/]+$/.test(p);
export const ARTICLE_TEMPLATE = '/_blog-article'; // dist/_pre/_blog-article.html

const HTML = 'text/html; charset=utf-8';
// Shared (CDN) cache for at most ~1 minute, plus one more minute served while refreshing. Kept short on purpose: an unpublished or
// deleted post must disappear promptly, while still absorbing traffic spikes. Browsers always revalidate (max-age=0).
const EDGE_CACHE = 'public, max-age=0, s-maxage=60, stale-while-revalidate=60';
const EMPTY_ROOT = '<div id="root"></div>';
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const withData = (html, data) => {
  const tag = `<script type="application/json" id="${DATA_SCRIPT_ID}">${safeJson(data)}</script>`;
  return html.includes('</body>') ? html.replace('</body>', () => `${tag}</body>`) : html + tag;
};

/** The pre-rendered template for a page, or (if the build step did not produce it) the plain shell with the marker placed in a minimal page frame. */
async function templateFor({ pre, marker, rootId, loadPre, loadShell }) {
  const built = await loadPre(pre);
  if (built && built.includes(marker)) return built;
  const shell = await loadShell();
  if (!shell || !shell.includes(EMPTY_ROOT)) return null;
  return shell.replace(EMPTY_ROOT, () => `<div id="root"><div class="wrap bpw"><div id="${rootId}">${marker}</div></div></div>`);
}

const noindexSeo = (title) => ({ title, description: DEFAULT_DESC, social: DEFAULT_SOCIAL_DESC, robots: ROBOTS_NOINDEX });

function unavailable(html, url) {
  return new Response(applySeo(html, noindexSeo('Blog temporarily unavailable · GiftOfy'), `${SITE_URL}${url.pathname}`), {
    status: 503, headers: { 'content-type': HTML, 'retry-after': '120', 'cache-control': 'no-store' },
  });
}

async function article({ url, env, fetchImpl, loadPre, loadShell, notFound }) {
  const slug = url.pathname.slice('/blog/'.length);
  if (!isValidSlug(slug)) return notFound();
  const tpl = await templateFor({ pre: ARTICLE_TEMPLATE, marker: ARTICLE_MARKER, rootId: ARTICLE_ROOT_ID, loadPre, loadShell });
  if (!tpl) return null; // no usable HTML at all: let the generic flow deal with it
  let post; let recent;
  try {
    [{ rows: [post] }, { rows: recent }] = await Promise.all([
      // status=eq.published is belt and braces: row-level security already hides drafts from the anon key.
      restGet(env, fetchImpl, `blog_posts?select=${FULL_COLUMNS}&slug=eq.${slug}&status=eq.published&limit=1`),
      restGet(env, fetchImpl, `blog_posts?select=${CARD_COLUMNS}&status=eq.published&slug=neq.${slug}&order=published_at.desc&limit=12`),
    ]);
  } catch (e) { if (e instanceof SupabaseUnavailable) return unavailable(tpl, url); throw e; }
  if (!post) return notFound(); // never published, unpublished, deleted, or still a draft: a real 404

  const seo = seoForPost(post);
  const region = articleHtml({ post, related: pickRelated(post, recent, 3) });
  let html = tpl.replace(ARTICLE_MARKER, () => region);
  html = withData(html, { slug: post.slug, title: seo.title, description: seo.description, canonical: seo.canonical });
  html = applySeo(html, seo, seo.canonical, { ogType: 'article', image: seo.image });
  return new Response(html, { status: 200, headers: { 'content-type': HTML, 'cache-control': EDGE_CACHE } });
}

async function list({ url, env, fetchImpl, loadPre, loadShell, notFound }) {
  const params = parseListParams(url.searchParams);
  const tpl = await templateFor({ pre: '/blog', marker: LIST_MARKER, rootId: 'blog-list-root', loadPre, loadShell });
  if (!tpl) return null;
  const qs = [`select=${CARD_COLUMNS}`, 'status=eq.published', 'order=published_at.desc', `limit=${PAGE_SIZE}`, `offset=${(params.page - 1) * PAGE_SIZE}`];
  if (params.category) qs.push(`category=eq.${encodeURIComponent(params.category)}`);
  // params.q was reduced to letters, digits, spaces, ' and - by sanitizeSearch(), so it cannot alter the filter's meaning.
  if (params.q) qs.push(`or=${encodeURIComponent(`(title.ilike.*${params.q}*,excerpt.ilike.*${params.q}*)`)}`);
  let posts; let total; let categories;
  try {
    const [l, c] = await Promise.all([restGet(env, fetchImpl, `blog_posts?${qs.join('&')}`, { count: true }), restGet(env, fetchImpl, 'rpc/blog_categories')]);
    posts = l.rows; total = l.total ?? posts.length; categories = c.rows.map((r) => ({ category: r.category, count: Number(r.count) }));
  } catch (e) { if (e instanceof SupabaseUnavailable) return unavailable(tpl, url); throw e; }
  if (posts.length === 0 && params.page > 1) return notFound(); // a page number past the end is a 404, not an empty page

  const base = seoForPath('/blog');
  const canonicalPath = `/blog${listQuery({ category: params.category, page: params.page })}`;
  const seo = {
    title: params.category ? `${params.category} articles · GiftOfy Blog` : params.page > 1 ? `${base.title} (page ${params.page})` : base.title,
    description: params.category ? `Articles about ${params.category} from the GiftOfy Blog: ideas, examples and practical advice.` : base.description,
    robots: params.q ? 'noindex,follow' : ROBOTS_INDEX, // search-result pages are for people, not the index
  };
  seo.social = seo.description;
  const html = applySeo(tpl.replace(LIST_MARKER, () => listHtml({ posts, categories, total, params })), seo, `${SITE_URL}${canonicalPath}`);
  return new Response(html, { status: 200, headers: { 'content-type': HTML, 'cache-control': params.q ? 'no-store' : EDGE_CACHE } });
}

/**
 * @returns {Promise<Response|null>} a Response, or null to let the middleware's normal flow handle the request.
 * @param {{url: URL, env: {url: string, key: string}, fetchImpl: typeof fetch, loadPre: (path: string) => Promise<string|null>, loadShell: () => Promise<string|null>, notFound: () => Promise<Response>}} ctx
 */
export function handleBlog(ctx) {
  return ctx.url.pathname === '/blog' ? list(ctx) : article(ctx);
}
