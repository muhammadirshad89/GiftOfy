// Test fixtures only (never imported by application code).
export const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
export const p = (...c) => ({ type: 'paragraph', content: c });
export const h = (level, text) => ({ type: 'heading', attrs: { level }, content: [t(text)] });
export const doc = (...c) => ({ type: 'doc', content: c });
const longText = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

export const makePost = (over = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Ten Birthday Wishes That Sound Like You',
  slug: 'ten-birthday-wishes-that-sound-like-you',
  excerpt: 'How to write a birthday message that feels personal instead of copied, with examples you can adapt.',
  content: doc(h(2, 'Start with one true detail'), p(t(longText(120))), h(2, 'Keep it short'), p(t(longText(120))), h(3, 'Tone check'), p(t('Be kind.'))),
  featured_image: 'https://abc.supabase.co/storage/v1/object/public/blog-images/posts/a.webp',
  image_alt: 'A birthday cake with candles', image_width: 1200, image_height: 630,
  category: 'Birthday ideas', tags: ['birthday', 'writing tips'], author: 'Amina Khan',
  status: 'published', seo_title: null, meta_description: null, seo_keywords: null, canonical_url: null,
  published_at: '2026-11-10T09:00:00.000Z', created_at: '2026-11-09T09:00:00.000Z', updated_at: '2026-11-10T09:00:00.000Z',
  ...over,
});
export const makeCards = (n, over = {}) => Array.from({ length: n }, (_, i) => makePost({ slug: `post-number-${i + 1}`, title: `Post number ${i + 1}`, category: i % 2 ? 'Weddings' : 'Birthday ideas', published_at: `2026-11-${String(20 - i).padStart(2, '0')}T09:00:00.000Z`, ...over }));
