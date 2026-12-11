// Blog management as an admin uses it: create, draft, publish, edit, unpublish, delete, preview, images, and who is allowed.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { blogDb, resetBlogDb } from '../test/fakeBlogSupabase.js';
import { doc, h, makePost, p, t } from '../blog/fixtures.js';

vi.mock('../lib/supabase.js', async () => import('../test/fakeBlogSupabase.js'));
// The real editor (TipTap) is covered headlessly in src/blog/editor.test.js; here a stand-in speaks the same JSON interface.
vi.mock('../components/blog/BlogRichTextEditor.jsx', () => ({
  default: ({ onChange }) => (
    <div>
      <textarea aria-label="Article body" onChange={(e) => onChange({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: e.target.value }] }] })} />
      <button type="button" onClick={() => onChange({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Body H1' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Some text' }] }] })}>stub: body with H1</button>
    </div>
  ),
}));

beforeAll(() => {
  window.scrollTo = () => {};
  if (!Blob.prototype.arrayBuffer) Blob.prototype.arrayBuffer = function arrayBuffer() { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsArrayBuffer(this); }); };
});
afterEach(() => vi.restoreAllMocks());
const at = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const byId = (id) => document.getElementById(id);
const type = (id, value) => fireEvent.change(byId(id), { target: { value } });
const click = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const PNG = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], 'cake.png', { type: 'image/png' });
const upload = async (file) => { await act(async () => { fireEvent.change(byId('f-featured_image'), { target: { files: [file] } }); }); };
// An upload is async (validate, optimise, send); wait until the editor actually holds the uploaded image.
const uploaded = () => waitFor(() => expect(document.querySelector('.bf-img img')).toBeTruthy());

async function fillValid() {
  await screen.findByRole('heading', { name: 'New post' });
  type('f-title', 'How to Write a Birthday Message');
  type('f-excerpt', 'Practical advice for writing a birthday message that feels personal and sounds like you.');
  type('f-category', 'Birthday ideas');
  fireEvent.change(screen.getByLabelText('Article body'), { target: { value: 'A body of text for the article.' } });
}

describe('who may use blog management', () => {
  it('a signed-out visitor is sent to the admin login', async () => {
    resetBlogDb({ admin: false, signedIn: false });
    at('/admin/blog');
    expect(await screen.findByRole('heading', { name: 'Admin login' })).toBeTruthy();
  });
  it('a signed-in user who is not an admin sees "no admin access" and no editor', async () => {
    resetBlogDb({ admin: false, signedIn: true });
    for (const path of ['/admin/blog', '/admin/blog/new']) {
      const { unmount } = at(path);
      expect(await screen.findByText('Your account doesn’t have admin access.')).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'New post' })).toBeNull();
      unmount();
    }
  });
  it('even if the screen were reached, the database refuses a non-admin write (defence in depth)', async () => {
    resetBlogDb({ admin: false, signedIn: true });
    const { savePost } = await import('../services/blogService.js');
    await expect(savePost({ status: 'draft', title: 'Sneaky post title', slug: 'sneaky', excerpt: 'x'.repeat(30), content: doc(p(t('x'))), category: 'x1', tags: [], author: 'a' })).rejects.toThrow(/permission/i);
    expect(blogDb().posts).toHaveLength(0);
  });
  it('the existing admin dashboard links to Blog management', async () => {
    resetBlogDb({ admin: true });
    at('/admin');
    expect((await screen.findByRole('link', { name: 'Blog management' })).getAttribute('href')).toBe('/admin/blog');
  });
});

describe('create, draft and publish', () => {
  beforeEach(() => resetBlogDb({ admin: true, posts: [] }));
  it('the slug is generated from the title until it is edited by hand', async () => {
    at('/admin/blog/new');
    await screen.findByRole('heading', { name: 'New post' });
    type('f-title', 'Ten Great Eid Wishes & Greetings!');
    expect(byId('f-slug').value).toBe('ten-great-eid-wishes-and-greetings');
    type('f-slug', 'my-own-slug');
    type('f-title', 'A totally different title');
    expect(byId('f-slug').value).toBe('my-own-slug');
  });
  it('saving an empty form shows field errors and saves nothing', async () => {
    at('/admin/blog/new');
    await screen.findByRole('heading', { name: 'New post' });
    await click('Save as draft');
    expect(await screen.findByText('Please fix the highlighted fields.')).toBeTruthy();
    expect(screen.getByText('Title is required.')).toBeTruthy();
    expect(byId('f-title').getAttribute('aria-invalid')).toBe('true');
    expect(blogDb().posts).toHaveLength(0);
  });
  it('Save as draft stores a draft with no publication date; it stays on the editor with a confirmation', async () => {
    at('/admin/blog/new');
    await fillValid();
    await click('Save as draft');
    expect(await screen.findByText('Draft saved.')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Edit post' })).toBeTruthy();
    const [row] = blogDb().posts;
    expect(row).toMatchObject({ status: 'draft', slug: 'how-to-write-a-birthday-message', author: 'GiftOfy', published_at: null });
    expect(row.content.content[0].content[0].text).toBe('A body of text for the article.');
  });
  it('Publish needs a featured image; once uploaded, publishing makes the post public with a date', async () => {
    at('/admin/blog/new');
    await fillValid();
    await click('Publish blog');
    expect(await screen.findByText('Add a featured image before publishing.')).toBeTruthy();
    expect(blogDb().posts).toHaveLength(0);
    await upload(PNG); await uploaded();
    await waitFor(() => expect(blogDb().uploads).toHaveLength(1));
    expect(blogDb().uploads[0]).toMatchObject({ bucket: 'blog-images' });
    expect(blogDb().uploads[0].path).toMatch(/^posts\/[\w-]+\.(png|webp)$/);
    await click('Publish blog');
    expect(await screen.findByText('Published. The article is now live.')).toBeTruthy();
    const [row] = blogDb().posts;
    expect(row.status).toBe('published');
    expect(row.published_at).toBeTruthy();
    expect(row.featured_image).toMatch(/^https:\/\/abc\.supabase\.co\/storage\/v1\/object\/public\/blog-images\/posts\//);
  });
  it('shows warnings (not errors) for a short article without alt text or meta description', async () => {
    at('/admin/blog/new');
    await fillValid(); await upload(PNG); await uploaded();
    await click('Publish blog');
    const warn = await screen.findByText('Worth a look before readers see it:');
    const text = warn.closest('.bf-warn').textContent;
    expect(text).toMatch(/words/); expect(text).toMatch(/alt text/); expect(text).toMatch(/meta description/);
  });
  it('a body H1 is converted to H2 on save, with a notice, so the title stays the only H1', async () => {
    at('/admin/blog/new');
    await fillValid();
    await click('stub: body with H1');
    await click('Save as draft');
    expect(await screen.findByText(/Level-1 headings in the body were converted to H2/)).toBeTruthy();
    expect(JSON.stringify(blogDb().posts[0].content)).not.toContain('"level":1');
  });
  it('a duplicate slug is refused with a friendly message', async () => {
    resetBlogDb({ admin: true, posts: [makePost({ slug: 'taken-slug' })] });
    at('/admin/blog/new');
    await fillValid();
    type('f-slug', 'taken-slug');
    await click('Save as draft');
    expect(await screen.findByText(/already used by another post/)).toBeTruthy();
    expect(blogDb().posts).toHaveLength(1);
  });
  it('the database’s own unique-slug error is also handled (two admins racing)', async () => {
    at('/admin/blog/new');
    await fillValid();
    blogDb().posts.push(makePost({ slug: 'how-to-write-a-birthday-message', id: 'other' }));
    // bypass the pre-check by making it pass once: the service falls through to the insert, which the database rejects
    const svc = await import('../services/blogService.js');
    vi.spyOn(await import('../services/blogService.js'), 'isSlugTaken').mockResolvedValue(false);
    await click('Save as draft');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeTruthy());
    expect(blogDb().posts.filter((r) => r.slug === 'how-to-write-a-birthday-message')).toHaveLength(1);
    expect(svc).toBeTruthy();
  });
});

describe('image upload rules', () => {
  beforeEach(() => resetBlogDb({ admin: true, posts: [] }));
  const reject = async (file, message) => {
    at('/admin/blog/new');
    await screen.findByRole('heading', { name: 'New post' });
    await upload(file);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(blogDb().uploads).toHaveLength(0);
  };
  it('rejects a non-image type', () => reject(new File(['<svg onload=alert(1)>'], 'x.svg', { type: 'image/svg+xml' }), 'Use a JPEG, PNG or WebP image.'));
  it('rejects a file over 5 MB', () => reject(Object.defineProperty(new File([new Uint8Array(12)], 'big.png', { type: 'image/png' }), 'size', { value: 6 * 1048576 }), /The limit is 5 MB/));
  it('rejects a file whose bytes are not an image even if it claims to be a PNG', () => reject(new File(['MZ this is an executable'], 'evil.png', { type: 'image/png' }), 'That file is not a valid JPEG, PNG or WebP image.'));
  it('rejects a file whose bytes do not match its declared type', () => reject(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], 'a.png', { type: 'image/png' }), 'The file contents do not match its type.'));
});

describe('edit, update, unpublish, delete', () => {
  const PUB = makePost({ id: 'p1', slug: 'live-article', title: 'A live published article', content: doc(h(2, 'Section'), p(t('Body text here.'))) });
  beforeEach(() => resetBlogDb({ admin: true, posts: [PUB] }));
  it('a published post shows Update / Unpublish (no "Save as draft") and updating keeps it live', async () => {
    at('/admin/blog/p1');
    await screen.findByRole('heading', { name: 'Edit post' });
    expect(screen.queryByRole('button', { name: 'Save as draft' })).toBeNull();
    type('f-title', 'A live published article (updated)');
    await click('Update published blog');
    expect(await screen.findByText('Published article updated.')).toBeTruthy();
    expect(blogDb().posts[0]).toMatchObject({ status: 'published', title: 'A live published article (updated)' });
  });
  it('Unpublish makes it a draft again and keeps the original publication date', async () => {
    at('/admin/blog/p1');
    await screen.findByRole('heading', { name: 'Edit post' });
    const date = blogDb().posts[0].published_at;
    await click('Unpublish');
    expect(await screen.findByText(/Unpublished/)).toBeTruthy();
    expect(blogDb().posts[0]).toMatchObject({ status: 'draft', published_at: date });
  });
  it('Delete asks for confirmation: cancelling keeps the post, confirming removes it and returns to the list', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    at('/admin/blog/p1');
    await screen.findByRole('heading', { name: 'Edit post' });
    await click('Delete');
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('cannot be undone'));
    expect(blogDb().posts).toHaveLength(1);
    confirm.mockReturnValue(true);
    await click('Delete');
    await waitFor(() => expect(blogDb().posts).toHaveLength(0));
    expect(await screen.findByRole('heading', { name: 'Blog management' })).toBeTruthy();
    expect(blogDb().removed.some((x) => x.startsWith('posts/'))).toBe(true); // its image was cleaned up too
  });
  it('Preview shows the article as readers will see it, marks it unpublished, and disables its links', async () => {
    resetBlogDb({ admin: true, posts: [makePost({ id: 'd1', slug: 'draft-article', status: 'draft', published_at: null })] });
    at('/admin/blog/d1');
    await screen.findByRole('heading', { name: 'Edit post' });
    await click('Preview');
    expect(await screen.findByText(/this article is not published/)).toBeTruthy();
    expect(document.querySelector('.bpw h1').textContent).toBe('Ten Birthday Wishes That Sound Like You');
    const link = document.querySelector('.bpw .bp-body a, .bpw .crumbs a');
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true }); link.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await click('← Back to editing');
    expect(await screen.findByRole('heading', { name: 'Edit post' })).toBeTruthy();
  });
});

describe('blog list in the admin', () => {
  const rows = [makePost({ id: 'a', slug: 'article-a', title: 'Article A published' }), makePost({ id: 'b', slug: 'article-b', title: 'Article B draft', status: 'draft', published_at: null, featured_image: null })];
  beforeEach(() => resetBlogDb({ admin: true, posts: rows }));
  it('lists every post with thumbnail, category, author, dates, status and actions; drafts are visible to the admin', async () => {
    at('/admin/blog');
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Article A published')).toBeTruthy();
    expect(within(table).getByText('Article B draft')).toBeTruthy();
    for (const col of ['Image', 'Title', 'Category', 'Author', 'Created', 'Updated', 'Published', 'Status', 'Actions']) expect(within(table).getByRole('columnheader', { name: col })).toBeTruthy();
    expect(table.querySelectorAll('.pill.published')).toHaveLength(1);
    expect(within(table).getAllByText('Draft').length).toBeGreaterThan(0);
    expect(table.querySelectorAll('img.bm-thumb')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'New post' }).getAttribute('href')).toBe('/admin/blog/new');
  });
  it('filters by status and search', async () => {
    at('/admin/blog');
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'draft' } });
    expect(screen.queryByText('Article A published')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Search posts'), { target: { value: 'zzz' } });
    expect(screen.getByText('No posts match.')).toBeTruthy();
  });
  it('Unpublish from the list, and Delete only after confirmation', async () => {
    at('/admin/blog');
    await screen.findByRole('table');
    const rowA = screen.getByText('Article A published').closest('tr');
    await act(async () => { fireEvent.click(within(rowA).getByRole('button', { name: 'Unpublish' })); });
    expect(await screen.findByText(/is now a draft and no longer public/)).toBeTruthy();
    expect(blogDb().posts.find((r) => r.id === 'a').status).toBe('draft');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await act(async () => { fireEvent.click(within(screen.getByText('Article B draft').closest('tr')).getByRole('button', { name: 'Delete' })); });
    expect(blogDb().posts).toHaveLength(2);
    confirm.mockReturnValue(true);
    await act(async () => { fireEvent.click(within(screen.getByText('Article B draft').closest('tr')).getByRole('button', { name: 'Delete' })); });
    await waitFor(() => expect(blogDb().posts).toHaveLength(1));
  });
  it('shows the empty state for a blog with no posts', async () => {
    resetBlogDb({ admin: true, posts: [] });
    at('/admin/blog');
    expect(await screen.findByText(/No posts yet/)).toBeTruthy();
  });
});
