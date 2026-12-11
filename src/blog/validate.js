// Validation + normalisation of a post before it is saved or published. Mirrors the CHECK constraints in
// supabase/migrations/008_blog_posts.sql (the database is the final authority; this gives friendly messages).
import { LIMITS } from './constants.js';
import { isValidSlug } from './slug.js';
import { countH1, normalizeDoc, renderDoc, wordCount, isDocEmpty, EMPTY_DOC } from './render.js';
import { safeUrl } from './html.js';

const len = (s) => [...String(s ?? '')].length;
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const orNull = (v) => { const s = str(v); return s || null; };

export function normalizeTags(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(',');
  const seen = new Set();
  const out = [];
  for (const t of raw) {
    const tag = String(t).trim().replace(/\s+/g, ' ');
    const key = tag.toLowerCase();
    if (tag && !seen.has(key)) { seen.add(key); out.push(tag); }
  }
  return out;
}

/**
 * @param {object} input editor state
 * @param {{publish?: boolean}} opts publish=true enforces the extra requirements for a public article
 * @returns {{ok: boolean, errors: Record<string,string>, warnings: string[], clean: object, h1Converted: boolean}}
 */
export function validatePost(input, { publish = false } = {}) {
  const errors = {};
  const warnings = [];
  const norm = normalizeDoc(input.content && typeof input.content === 'object' ? input.content : EMPTY_DOC);

  const clean = {
    title: str(input.title),
    slug: str(input.slug),
    excerpt: str(input.excerpt),
    content: norm.doc,
    featured_image: orNull(input.featured_image),
    image_alt: orNull(input.image_alt),
    image_width: Number.isInteger(input.image_width) ? input.image_width : null,
    image_height: Number.isInteger(input.image_height) ? input.image_height : null,
    category: str(input.category),
    tags: normalizeTags(input.tags),
    author: str(input.author) || 'GiftOfy',
    seo_title: orNull(input.seo_title),
    meta_description: orNull(input.meta_description),
    seo_keywords: orNull(input.seo_keywords),
    canonical_url: orNull(input.canonical_url),
  };

  const between = (field, label, [lo, hi]) => {
    const n = len(clean[field]);
    if (n < lo) errors[field] = n === 0 ? `${label} is required.` : `${label} must be at least ${lo} characters.`;
    else if (n > hi) errors[field] = `${label} must be ${hi} characters or fewer.`;
  };
  between('title', 'Title', LIMITS.title);
  between('excerpt', 'Excerpt', LIMITS.excerpt);
  between('category', 'Category', LIMITS.category);
  if (!clean.slug) errors.slug = 'Slug is required.';
  else if (!isValidSlug(clean.slug)) errors.slug = 'Use 3–100 lowercase letters and numbers separated by single hyphens.';
  if (len(clean.author) > LIMITS.author) errors.author = `Author must be ${LIMITS.author} characters or fewer.`;
  if (clean.seo_title && len(clean.seo_title) > LIMITS.seoTitle) errors.seo_title = `SEO title must be ${LIMITS.seoTitle} characters or fewer.`;
  if (clean.meta_description && len(clean.meta_description) > LIMITS.metaDescription) errors.meta_description = `Meta description must be ${LIMITS.metaDescription} characters or fewer.`;
  if (clean.seo_keywords && len(clean.seo_keywords) > LIMITS.seoKeywords) errors.seo_keywords = `Keywords must be ${LIMITS.seoKeywords} characters or fewer.`;
  if (clean.image_alt && len(clean.image_alt) > LIMITS.imageAlt) errors.image_alt = `Alt text must be ${LIMITS.imageAlt} characters or fewer.`;
  if (clean.tags.length > LIMITS.tags) errors.tags = `Use at most ${LIMITS.tags} tags.`;
  else if (clean.tags.some((t) => len(t) > LIMITS.tag)) errors.tags = `Each tag must be ${LIMITS.tag} characters or fewer.`;
  if (clean.featured_image && !safeUrl(clean.featured_image, { httpsOnly: true })) errors.featured_image = 'The featured image must be an https URL.';
  if (clean.canonical_url) {
    let ok = false;
    try { ok = new URL(clean.canonical_url).protocol === 'https:'; } catch { ok = false; }
    if (!ok) errors.canonical_url = 'The canonical URL must be a full https:// address.';
  }
  if (JSON.stringify(clean.content).length > LIMITS.contentBytes) errors.content = 'The article is too long to save.';

  if (publish) {
    if (!clean.featured_image) errors.featured_image = 'Add a featured image before publishing.';
    if (isDocEmpty(clean.content)) errors.content = 'Write the article before publishing.';
  }

  const words = wordCount(renderDoc(clean.content).text);
  if (publish && !errors.content && words < 300) warnings.push(`This article has ${words} words. Helpful articles are usually at least 300 words; very short posts can read as thin content.`);
  if (publish && clean.featured_image && !clean.image_alt) warnings.push('No image alt text: the title will be used. A short description of the image is better for accessibility and search.');
  if (publish && !clean.meta_description) warnings.push('No meta description: the excerpt will be used in search results.');
  if (norm.changed || countH1(input.content) > 0) warnings.push('Level-1 headings in the body were converted to H2 — the post title is the page’s only H1.');

  return { ok: Object.keys(errors).length === 0, errors, warnings, clean, h1Converted: norm.changed };
}
