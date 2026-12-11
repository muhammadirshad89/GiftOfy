// /sitemap-blog.xml: the published posts, generated per request from the database so publishing, editing and
// unpublishing are reflected without a rebuild. The static sitemap.xml (page registry) is untouched.
import { SITE_URL } from '../data/siteConfig.js';
import { isValidSlug } from './slug.js';
import { restGet } from './supabaseRest.js';

const day = (s) => String(s || '').slice(0, 10);
const lastmod = (r) => [day(r.updated_at), day(r.published_at)].sort().pop();

export async function blogSitemapXml({ env, fetchImpl }) {
  const { rows } = await restGet(env, fetchImpl, 'blog_posts?select=slug,updated_at,published_at,canonical_url&status=eq.published&order=published_at.desc&limit=5000');
  const urls = rows
    // A sitemap lists canonical URLs only: a post whose canonical points elsewhere does not belong here.
    .filter((r) => isValidSlug(r.slug) && (!r.canonical_url || r.canonical_url === `${SITE_URL}/blog/${r.slug}`))
    .map((r) => `<url><loc>${SITE_URL}/blog/${r.slug}</loc><lastmod>${lastmod(r)}</lastmod></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}${urls ? '\n' : ''}</urlset>\n`;
}
