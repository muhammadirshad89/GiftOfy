// Shared constants for the blog. Pure data: safe to import from the browser, Node (build, tests) and the Vercel edge.
export const BLOG_PATH = '/blog';
export const PAGE_SIZE = 9;

/** Build-time template slug. Contains an underscore, which the slug rules forbid, so it can never collide with a real post. */
export const TEMPLATE_SLUG = '_article';
/** Placeholders inside the pre-rendered shell that the edge replaces with the dynamic region (see src/blog/edge.js). */
export const ARTICLE_MARKER = '<!--BLOG_ARTICLE-->';
export const LIST_MARKER = '<!--BLOG_LIST-->';
export const DATA_SCRIPT_ID = 'blog-data';
export const ARTICLE_ROOT_ID = 'blog-article-root';
export const LIST_ROOT_ID = 'blog-list-root';

export const LIMITS = {
  title: [5, 160], slug: [3, 100], excerpt: [20, 320], category: [2, 40],
  seoTitle: 70, metaDescription: 170, seoKeywords: 200, author: 80, imageAlt: 200,
  tags: 12, tag: 30, contentBytes: 400000, query: 60,
};

export const SUGGESTED_CATEGORIES = [
  'Birthday ideas', 'Anniversary & love', 'Weddings', 'Festivals & Eid', 'Friendship', 'Gratitude', 'Writing tips', 'Digital greetings',
];

export const IMAGE_BUCKET = 'blog-images';
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const IMAGE_MAX_WIDTH = 1600;

export const CARD_COLUMNS = 'id,title,slug,excerpt,featured_image,image_alt,image_width,image_height,category,tags,author,published_at,updated_at';
export const FULL_COLUMNS = `${CARD_COLUMNS},content,seo_title,meta_description,seo_keywords,canonical_url`;
