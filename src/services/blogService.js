// All blog data access in the browser. Public reads rely on RLS (published posts only); every admin write
// is enforced by RLS too (supabase/migrations/008_blog_posts.sql), so nothing here is a security boundary.
import { supabase, isConfigured, url } from '../lib/supabase.js';
import { CARD_COLUMNS, FULL_COLUMNS, IMAGE_BUCKET } from '../blog/constants.js';
import { bucketPathFromUrl, extFor, prepareImage, validateImageFile } from '../blog/image.js';
import { pageRange, pickRelated } from '../blog/query.js';

export class BlogError extends Error {
  constructor(userMessage, cause) { super(userMessage); this.userMessage = userMessage; this.cause = cause; }
}
const need = () => { if (!isConfigured || !supabase) throw new BlogError('The blog isn’t connected to its database yet.'); };

function fail(error, fallback) {
  const code = error?.code;
  if (code === '23505') throw new BlogError('That URL slug is already used by another post. Choose a different slug.', error);
  if (code === '42501') throw new BlogError('You don’t have permission to do that. Sign in as an admin and try again.', error);
  if (code === '23514') throw new BlogError('One of the fields has a value the database rejects (check lengths, the slug format and that published posts have an image).', error);
  throw new BlogError(fallback, error);
}

// ---- public ---------------------------------------------------------------------------------------
export async function listPublished({ q = '', category = '', page = 1 } = {}) {
  need();
  const [from, to] = pageRange(page);
  let query = supabase.from('blog_posts').select(CARD_COLUMNS, { count: 'exact' })
    .eq('status', 'published').order('published_at', { ascending: false }).range(from, to);
  if (category) query = query.eq('category', category);
  if (q) query = query.or(`title.ilike.*${q}*,excerpt.ilike.*${q}*`); // q is pre-sanitised by sanitizeSearch()
  const { data, error, count } = await query;
  if (error) fail(error, 'We couldn’t load the articles. Please try again.');
  return { posts: data || [], total: count ?? (data || []).length };
}

export async function listCategories() {
  need();
  const { data, error } = await supabase.rpc('blog_categories');
  if (error) fail(error, 'We couldn’t load the categories.');
  return (data || []).map((r) => ({ category: r.category, count: Number(r.count) }));
}

/** One published post (drafts are never returned here, even to a signed-in admin) plus related posts. */
export async function getPublishedPost(slug) {
  need();
  const { data, error } = await supabase.from('blog_posts').select(FULL_COLUMNS).eq('slug', slug).eq('status', 'published').maybeSingle();
  if (error) fail(error, 'We couldn’t load this article. Please try again.');
  if (!data) return { post: null, related: [] };
  const rel = await supabase.from('blog_posts').select(CARD_COLUMNS).eq('status', 'published').neq('slug', slug).order('published_at', { ascending: false }).limit(12);
  return { post: data, related: pickRelated(data, rel.data || [], 3) };
}

// ---- admin ----------------------------------------------------------------------------------------
const ADMIN_COLUMNS = `${FULL_COLUMNS},status,created_at`;

export async function listAdminPosts() {
  need();
  const { data, error } = await supabase.from('blog_posts').select(`${CARD_COLUMNS},status,created_at`).order('updated_at', { ascending: false }).limit(500);
  if (error) fail(error, 'We couldn’t load the posts.');
  return data || [];
}

export async function getAdminPost(id) {
  need();
  const { data, error } = await supabase.from('blog_posts').select(ADMIN_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail(error, 'We couldn’t load that post.');
  return data;
}

export async function isSlugTaken(slug, excludeId = null) {
  need();
  const { data, error } = await supabase.from('blog_posts').select('id').eq('slug', slug).limit(2);
  if (error) fail(error, 'We couldn’t check that slug.');
  return (data || []).some((r) => r.id !== excludeId);
}

/** Creates (no id) or updates (id) a post. `fields` must come from validatePost().clean. */
export async function savePost({ id, status, ...fields }) {
  need();
  const row = { ...fields, status };
  if (status === 'published') row.published_at = fields.published_at || undefined; // the database sets it on first publish
  if (!id) {
    const { data, error } = await supabase.from('blog_posts').insert(row).select(ADMIN_COLUMNS).single();
    if (error) fail(error, 'We couldn’t save the post. Please try again.');
    return data;
  }
  const { data, error } = await supabase.from('blog_posts').update(row).eq('id', id).select(ADMIN_COLUMNS).single();
  if (error) fail(error, 'We couldn’t save the post. Please try again.');
  return data;
}

export async function setPostStatus(id, status) {
  need();
  const { data, error } = await supabase.from('blog_posts').update({ status }).eq('id', id).select(ADMIN_COLUMNS).single();
  if (error) fail(error, status === 'published' ? 'We couldn’t publish the post.' : 'We couldn’t unpublish the post.');
  return data;
}

export async function deletePost(id, featuredImage) {
  need();
  const { error } = await supabase.from('blog_posts').delete().eq('id', id);
  if (error) fail(error, 'We couldn’t delete the post.');
  const path = bucketPathFromUrl(featuredImage, url);
  if (path) { try { await supabase.storage.from(IMAGE_BUCKET).remove([path]); } catch { /* the post is gone; an orphaned file is harmless */ } }
}

/** Validates, optimises and uploads one image with the signed-in admin's session. Returns its public URL and size. */
export async function uploadBlogImage(file) {
  need();
  const problem = await validateImageFile(file);
  if (problem) throw new BlogError(problem);
  const { blob, contentType, width, height } = await prepareImage(file);
  const name = `posts/${crypto.randomUUID()}.${extFor(contentType)}`;
  const { error } = await supabase.storage.from(IMAGE_BUCKET).upload(name, blob, { contentType, cacheControl: '31536000', upsert: false });
  if (error) fail(error, 'The image upload failed. Please try again.');
  const { data } = supabase.storage.from(IMAGE_BUCKET).getPublicUrl(name);
  return { url: data.publicUrl, width, height };
}
