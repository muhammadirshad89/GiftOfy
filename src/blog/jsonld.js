// Structured data + SEO values for blog pages. Pure functions of the post, shared by the edge handler and the client.
import { BRAND, SITE_URL } from '../data/siteConfig.js';
import { ROBOTS_INDEX } from '../seo/routes.js';
import { titleize } from '../seo/format.js';
import { renderDoc } from './render.js';

const abs = (path) => `${SITE_URL}${path}`;
export const postPath = (slug) => `/blog/${slug}`;
const iso = (s) => (s ? new Date(s).toISOString() : undefined);
const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);

const publisher = () => ({ '@type': 'Organization', name: BRAND, url: abs('/'), logo: { '@type': 'ImageObject', url: abs('/logo-512.png') } });
const authorOf = (name) => (!name || name.trim().toLowerCase() === BRAND.toLowerCase()
  ? { '@type': 'Organization', name: BRAND, url: abs('/') }
  : { '@type': 'Person', name });

export const canonicalOf = (post) => post.canonical_url || abs(postPath(post.slug));

export function articleLdFor(post) {
  const { text } = renderDoc(post.content);
  const kw = [...(post.tags || []), ...(post.seo_keywords ? post.seo_keywords.split(',').map((k) => k.trim()) : [])].filter(Boolean);
  return {
    '@context': 'https://schema.org', '@type': 'Article',
    headline: clip(post.title, 110), description: post.meta_description || post.excerpt, inLanguage: 'en',
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalOf(post) },
    url: canonicalOf(post),
    ...(post.featured_image ? { image: [post.featured_image] } : {}),
    datePublished: iso(post.published_at), dateModified: iso(post.updated_at || post.published_at),
    author: authorOf(post.author), publisher: publisher(),
    articleSection: post.category, ...(kw.length ? { keywords: [...new Set(kw)].join(', ') } : {}),
    wordCount: text ? text.trim().split(/\s+/).length : 0,
  };
}

export const breadcrumbTrail = (post) => [['Home', '/'], ['Blog', '/blog'], [post.title, postPath(post.slug)]];
export const breadcrumbLdFor = (trail) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: trail.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(path) })),
});

export function listLdFor(posts) {
  return {
    '@context': 'https://schema.org', '@type': 'Blog', name: `${BRAND} Blog`, url: abs('/blog'), inLanguage: 'en', publisher: publisher(),
    blogPost: posts.map((p) => ({ '@type': 'BlogPosting', headline: clip(p.title, 110), url: abs(postPath(p.slug)), datePublished: iso(p.published_at), ...(p.featured_image ? { image: p.featured_image } : {}) })),
  };
}

/** The head values for one post, in the shape applySeo() expects. */
export function seoForPost(post) {
  const description = clip(post.meta_description || post.excerpt, 170);
  return { title: titleize(post.seo_title || post.title, BRAND), description, social: description, robots: ROBOTS_INDEX, canonical: canonicalOf(post), image: post.featured_image || null };
}
