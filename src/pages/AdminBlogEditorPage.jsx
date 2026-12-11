import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { articleHtml } from '../blog/articleHtml.js';
import { LIMITS, SUGGESTED_CATEGORIES } from '../blog/constants.js';
import { EMPTY_DOC } from '../blog/render.js';
import { isValidSlug, slugify } from '../blog/slug.js';
import { validatePost } from '../blog/validate.js';
import Button from '../components/Button.jsx';
import { deletePost, getAdminPost, isSlugTaken, listCategories, savePost, uploadBlogImage } from '../services/blogService.js';
import useSeo from '../utils/useSeo.js';
import '../styles/blog-admin.css';

// The editor (TipTap + ProseMirror) is the heaviest dependency: load it only when an admin opens this screen.
const BlogRichTextEditor = lazy(() => import('../components/blog/BlogRichTextEditor.jsx'));

const BLANK = {
  title: '', slug: '', excerpt: '', content: EMPTY_DOC, featured_image: '', image_alt: '', image_width: null, image_height: null,
  category: '', tags: '', author: 'GiftOfy', seo_title: '', meta_description: '', seo_keywords: '', canonical_url: '',
};
const fromRow = (r) => ({
  ...BLANK, title: r.title, slug: r.slug, excerpt: r.excerpt, content: r.content || EMPTY_DOC, featured_image: r.featured_image || '', image_alt: r.image_alt || '',
  image_width: r.image_width ?? null, image_height: r.image_height ?? null, category: r.category, tags: (r.tags || []).join(', '), author: r.author,
  seo_title: r.seo_title || '', meta_description: r.meta_description || '', seo_keywords: r.seo_keywords || '', canonical_url: r.canonical_url || '',
});
const metaOf = (r) => ({ id: r.id, status: r.status, published_at: r.published_at, created_at: r.created_at, updated_at: r.updated_at });
const FIELD_ORDER = ['title', 'slug', 'excerpt', 'category', 'featured_image', 'content', 'tags', 'author', 'seo_title', 'meta_description', 'seo_keywords', 'canonical_url', 'image_alt'];

function Counter({ value, max }) {
  const n = [...String(value || '')].length;
  return <span className={`cnt${n > max ? ' over' : ''}`} aria-hidden="true">{n}/{max}</span>;
}

export default function AdminBlogEditorPage() {
  useSeo({ title: 'Blog editor', noindex: true });
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState(BLANK);
  const [post, setPost] = useState(null);            // saved metadata (null until the first save)
  const [loading, setLoading] = useState(Boolean(id));
  const [errors, setErrors] = useState({});
  const [warnings, setWarnings] = useState([]);
  // { type: 'ok' | 'err', text }. After the first save the route changes (/new -> /:id) and this page remounts, so the confirmation travels in the navigation state.
  const [msg, setMsg] = useState(() => (location.state?.saved ? { type: 'ok', text: location.state.saved } : null));
  const [saving, setSaving] = useState('');
  const [slugTouched, setSlugTouched] = useState(Boolean(id));
  const [slugState, setSlugState] = useState('');    // '' | 'taken' | 'ok'
  const [preview, setPreview] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [cats, setCats] = useState(SUGGESTED_CATEGORIES);
  const [uploading, setUploading] = useState(false);
  const topRef = useRef(null);
  const published = post?.status === 'published';

  useEffect(() => { listCategories().then((c) => setCats([...new Set([...SUGGESTED_CATEGORIES, ...c.map((x) => x.category)])])).catch(() => {}); }, []);

  // Loads the post for the route's id. It depends on `id` ONLY: depending on the loaded post as well would make React run this
  // effect's cleanup the moment the post arrives, marking the request stale before `loading` could be cleared.
  // `loadedId` records which post this page already holds (e.g. just saved), so nothing is fetched twice.
  const loadedId = useRef(null);
  useEffect(() => {
    if (!id) { loadedId.current = null; return undefined; }
    if (loadedId.current === id) { setLoading(false); return undefined; }
    let live = true;
    setLoading(true);
    getAdminPost(id)
      .then((r) => { if (!live) return; if (!r) setMsg({ type: 'err', text: 'That post was not found.' }); else { loadedId.current = id; setForm(fromRow(r)); setPost(metaOf(r)); } })
      .catch((e) => live && setMsg({ type: 'err', text: e.userMessage || 'Could not load the post.' }))
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = useCallback((patch) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); setMsg(null); }, []);
  const field = (name) => ({ value: form[name] ?? '', onChange: (e) => change({ [name]: e.target.value }), 'aria-invalid': errors[name] ? 'true' : undefined, 'aria-describedby': errors[name] ? `err-${name}` : undefined });
  const fieldError = (name) => errors[name] && <p className="err" id={`err-${name}`} role="alert">{errors[name]}</p>;

  const onTitle = (e) => {
    const title = e.target.value;
    change({ title, ...(slugTouched ? {} : { slug: slugify(title) }) });
    if (!slugTouched) setSlugState('');
  };
  const onSlug = (e) => {
    setSlugTouched(true); setSlugState('');
    change({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-') });
  };
  const checkSlug = async () => {
    const slug = slugify(form.slug);
    if (slug !== form.slug) change({ slug });
    if (!isValidSlug(slug)) { setSlugState(''); return; }
    try { setSlugState((await isSlugTaken(slug, post?.id)) ? 'taken' : 'ok'); } catch { setSlugState(''); }
  };

  async function onImage(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true); setMsg(null);
    try { const { url, width, height } = await uploadBlogImage(file); change({ featured_image: url, image_width: width, image_height: height }); setErrors((er) => ({ ...er, featured_image: undefined })); }
    catch (err) { setMsg({ type: 'err', text: err.userMessage || 'The image upload failed.' }); } finally { setUploading(false); }
  }

  async function submit(action) {
    const publish = action === 'publish' || action === 'update';
    const status = publish ? 'published' : 'draft';
    const r = validatePost(form, { publish });
    setErrors(r.errors); setWarnings(r.warnings); setMsg(null);
    if (!r.ok) {
      setMsg({ type: 'err', text: 'Please fix the highlighted fields.' });
      const first = FIELD_ORDER.find((k) => r.errors[k]);
      setTimeout(() => (document.getElementById(`f-${first}`) || topRef.current)?.focus?.(), 0);
      return;
    }
    setSaving(action);
    try {
      if (await isSlugTaken(r.clean.slug, post?.id)) { setErrors({ slug: 'That URL slug is already used by another post. Choose a different one.' }); setSlugState('taken'); setMsg({ type: 'err', text: 'Please fix the highlighted fields.' }); return; }
      const row = await savePost({ id: post?.id, status, ...r.clean });
      loadedId.current = row.id; // this page already holds the saved post: the route change that follows must not reload it
      setForm(fromRow(row)); setPost(metaOf(row)); setDirty(false); setSlugState('');
      setMsg({ type: 'ok', text: { draft: 'Draft saved.', publish: 'Published. The article is now live.', update: 'Published article updated.', unpublish: 'Unpublished. The article is now a draft and no longer public.' }[action] });
      if (!id) navigate(`/admin/blog/${row.id}`, { replace: true, state: { saved: 'Draft saved.' } });
    } catch (e) { setMsg({ type: 'err', text: e.userMessage || 'Could not save the post.' }); } finally { setSaving(''); }
  }

  async function remove() {
    if (!post) return;
    if (!window.confirm(`Delete “${form.title || 'this post'}”? This permanently removes it and cannot be undone.`)) return;
    setSaving('delete');
    try { await deletePost(post.id, form.featured_image); setDirty(false); navigate('/admin/blog'); } catch (e) { setMsg({ type: 'err', text: e.userMessage || 'Could not delete the post.' }); setSaving(''); }
  }

  if (loading) return <section className="wrap adm"><p role="status">Loading post…</p></section>;

  const draftPost = () => {
    const c = validatePost(form).clean;
    const now = new Date().toISOString();
    return { ...c, title: c.title || 'Untitled article', slug: c.slug || 'preview', excerpt: c.excerpt || '', category: c.category || 'Uncategorized', published_at: post?.published_at || now, updated_at: now };
  };

  if (preview) {
    return (
      <section className="wrap adm">
        <div className="bp-previewbar" role="status"><span><b>Preview</b> — {published ? 'this is how your edits will look once updated' : 'this article is not published'}. Links are disabled here.</span><Button size="sm" onClick={() => setPreview(false)}>← Back to editing</Button></div>
        {/* eslint-disable-next-line react/no-danger */}
        <div className="bpw" onClick={(e) => { if (e.target.closest('a,button')) e.preventDefault(); }} dangerouslySetInnerHTML={{ __html: articleHtml({ post: draftPost(), related: [] }) }} />
      </section>
    );
  }

  const busy = Boolean(saving) || uploading;
  return (
    <section className="wrap adm">
      <div className="adh">
        <h1 className="h2" tabIndex={-1} ref={topRef}>{post ? 'Edit post' : 'New post'}</h1>
        <div className="row"><Button to="/admin/blog" variant="ghost" size="sm">← All posts</Button>{published && <Button to={`/blog/${post ? form.slug : ''}`} variant="ghost" size="sm">View live</Button>}</div>
      </div>
      {post && <p className="mut">Status: <span className={`pill ${post.status}`}>{published ? 'Published' : 'Draft'}</span>{dirty && ' · Unsaved changes'}</p>}
      {msg && <p className={msg.type === 'ok' ? 'bf-ok' : 'err'} role={msg.type === 'ok' ? 'status' : 'alert'}>{msg.text}</p>}
      {warnings.length > 0 && <div className="bf-warn" role="status"><b>Worth a look before readers see it:</b><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}

      <div className="wcard bf">
        <label>Title <Counter value={form.title} max={LIMITS.title[1]} />
          <input id="f-title" type="text" {...field('title')} onChange={onTitle} maxLength={200} autoComplete="off" />
          <span className="hint">This is the page’s main heading (H1).</span>{fieldError('title')}</label>

        <label>URL slug
          <input id="f-slug" type="text" {...field('slug')} onChange={onSlug} onBlur={checkSlug} maxLength={100} autoComplete="off" spellCheck="false" />
          <span className="hint">Public address: /blog/{form.slug || 'your-slug'}{slugState === 'ok' && ' — available'}{slugState === 'taken' && ' — already in use'}</span>{fieldError('slug')}</label>

        <label>Short excerpt <Counter value={form.excerpt} max={LIMITS.excerpt[1]} />
          <textarea id="f-excerpt" rows={3} {...field('excerpt')} maxLength={400} />
          <span className="hint">One or two sentences shown on cards and under the title.</span>{fieldError('excerpt')}</label>

        <div className="row2">
          <label>Category
            <input id="f-category" type="text" list="blog-cats" {...field('category')} maxLength={60} autoComplete="off" />
            <datalist id="blog-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>{fieldError('category')}</label>
          <label>Author name
            <input id="f-author" type="text" {...field('author')} maxLength={100} />{fieldError('author')}</label>
        </div>

        <fieldset>
          <legend>Featured image</legend>
          <div className="bf-img">
            {form.featured_image && <img src={form.featured_image} alt={form.image_alt || 'Featured image preview'} />}
            <div>
              <input id="f-featured_image" type="file" accept="image/jpeg,image/png,image/webp" onChange={onImage} disabled={uploading} aria-label="Upload featured image" />
              <p className="hint mut">JPEG, PNG or WebP, up to 5 MB. Large images are resized and converted to WebP before upload.</p>
              {uploading && <p role="status">Uploading…</p>}
              {form.featured_image && <Button size="sm" variant="ghost" onClick={() => change({ featured_image: '', image_alt: '', image_width: null, image_height: null })}>Remove image</Button>}
              {fieldError('featured_image')}
            </div>
          </div>
          <label>Image alt text <Counter value={form.image_alt} max={LIMITS.imageAlt} />
            <input id="f-image_alt" type="text" {...field('image_alt')} maxLength={250} />
            <span className="hint">Describe the image for people who can’t see it. Shown to search engines too.</span>{fieldError('image_alt')}</label>
        </fieldset>

        <div>
          <b id="content-label">Article</b>
          <p className="hint mut">Use H2 and H3 for sections. The title above is the page’s only H1 — any H1 you add here is converted to H2 when you save.</p>
          <Suspense fallback={<p role="status">Loading editor…</p>}>
            <BlogRichTextEditor value={form.content} onChange={(content) => change({ content })} onUploadImage={uploadBlogImage} disabled={Boolean(saving)} />
          </Suspense>
          {fieldError('content')}
        </div>

        <label>Tags
          <input id="f-tags" type="text" {...field('tags')} maxLength={400} />
          <span className="hint">Comma-separated, up to {LIMITS.tags}.</span>{fieldError('tags')}</label>

        <details>
          <summary>Search and social settings (optional)</summary>
          <div className="bf" style={{ marginTop: 12 }}>
            <label>SEO title <Counter value={form.seo_title} max={LIMITS.seoTitle} />
              <input id="f-seo_title" type="text" {...field('seo_title')} maxLength={90} />
              <span className="hint">Leave empty to use the article title.</span>{fieldError('seo_title')}</label>
            <label>Meta description <Counter value={form.meta_description} max={LIMITS.metaDescription} />
              <textarea id="f-meta_description" rows={2} {...field('meta_description')} maxLength={220} />
              <span className="hint">Leave empty to use the excerpt.</span>{fieldError('meta_description')}</label>
            <label>SEO keywords
              <input id="f-seo_keywords" type="text" {...field('seo_keywords')} maxLength={250} />
              <span className="hint">Optional, comma-separated. Search engines give this little weight.</span>{fieldError('seo_keywords')}</label>
            <label>Canonical URL
              <input id="f-canonical_url" type="url" {...field('canonical_url')} placeholder="https://" />
              <span className="hint">Only set this if the same article is published elsewhere first. Leave empty otherwise.</span>{fieldError('canonical_url')}</label>
          </div>
        </details>

        <div className="bf-actions">
          {!published && <Button disabled={busy} onClick={() => submit('draft')}>{saving === 'draft' ? 'Saving…' : 'Save as draft'}</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => setPreview(true)}>Preview</Button>
          {published
            ? <Button disabled={busy} onClick={() => submit('update')}>{saving === 'update' ? 'Updating…' : 'Update published blog'}</Button>
            : <Button disabled={busy} onClick={() => submit('publish')}>{saving === 'publish' ? 'Publishing…' : 'Publish blog'}</Button>}
          {published && <Button variant="ghost" disabled={busy} onClick={() => submit('unpublish')}>{saving === 'unpublish' ? 'Unpublishing…' : 'Unpublish'}</Button>}
          {post && <Button variant="ghost" disabled={busy} onClick={remove}>Delete</Button>}
        </div>
      </div>
      <p className="mut"><Link to="/admin/blog">Back to all posts</Link></p>
    </section>
  );
}
