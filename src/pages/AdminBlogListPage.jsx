import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '../components/Button.jsx';
import { deletePost, listAdminPosts, setPostStatus } from '../services/blogService.js';
import useSeo from '../utils/useSeo.js';
import '../styles/blog-admin.css';

const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '–');

/** Blog management: every post with its status and actions. Publishing happens in the editor so all validation lives in one place. */
export default function AdminBlogListPage() {
  useSeo({ title: 'Blog management', noindex: true });
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try { setRows(await listAdminPosts()); setErr(''); } catch (e) { setErr(e.userMessage || 'Could not load the posts.'); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (rows || []).filter((r) => (filter === 'all' || r.status === filter)
    && (!q.trim() || `${r.title} ${r.slug} ${r.category} ${r.author}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, q, filter]);
  const count = (s) => (rows || []).filter((r) => r.status === s).length;

  async function unpublish(r) {
    setBusy(r.id); setMsg(''); setErr('');
    try { const row = await setPostStatus(r.id, 'draft'); setRows((all) => all.map((x) => (x.id === r.id ? { ...x, ...row } : x))); setMsg(`“${r.title}” is now a draft and no longer public.`); } catch (e) { setErr(e.userMessage); } finally { setBusy(''); }
  }
  async function remove(r) {
    if (!window.confirm(`Delete “${r.title}”? This permanently removes the post and cannot be undone.`)) return;
    setBusy(r.id); setMsg(''); setErr('');
    try { await deletePost(r.id, r.featured_image); setRows((all) => all.filter((x) => x.id !== r.id)); setMsg(`“${r.title}” was deleted.`); } catch (e) { setErr(e.userMessage); } finally { setBusy(''); }
  }

  return (
    <section className="wrap adm">
      <div className="adh">
        <h1 className="h2">Blog management</h1>
        <div className="row"><Button to="/admin" variant="ghost" size="sm">← Wishes dashboard</Button><Button to="/admin/blog/new" size="sm">New post</Button></div>
      </div>
      <div className="ast">
        {[['Total posts', (rows || []).length], ['Published', count('published')], ['Drafts', count('draft')]].map(([l, n]) => <div key={l}><b>{rows ? n : '–'}</b>{l}</div>)}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {msg && <p className="bf-ok" role="status">{msg}</p>}
      <div className="wcard">
        <div className="atb">
          <input type="search" aria-label="Search posts" placeholder="Search title, slug, category, author" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Filter by status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All statuses</option><option value="published">Published</option><option value="draft">Draft</option>
          </select>
        </div>
        {rows === null ? <p role="status">Loading posts…</p> : shown.length === 0 ? <p>{rows.length === 0 ? 'No posts yet. Create the first one with “New post”.' : 'No posts match.'}</p> : (
          <div className="tw">
            <table className="at">
              <thead><tr><th>Image</th><th>Title</th><th>Category</th><th>Author</th><th>Created</th><th>Updated</th><th>Published</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td>{r.featured_image ? <img className="bm-thumb" src={r.featured_image} alt="" loading="lazy" /> : <span className="bm-thumb" aria-label="No image" />}</td>
                    <td><Link className="bm-title" to={`/admin/blog/${r.id}`}>{r.title}</Link><span className="bm-slug">/blog/{r.slug}</span></td>
                    <td>{r.category}</td><td>{r.author}</td><td>{fmt(r.created_at)}</td><td>{fmt(r.updated_at)}</td><td>{fmt(r.published_at)}</td>
                    <td><span className={`pill ${r.status}`}>{r.status === 'published' ? 'Published' : 'Draft'}</span></td>
                    <td>
                      <div className="act">
                        <Button to={`/admin/blog/${r.id}`} size="sm" variant="ghost">Edit</Button>
                        {r.status === 'published' && <Button to={`/blog/${r.slug}`} size="sm" variant="ghost">View</Button>}
                        {r.status === 'published' && <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => unpublish(r)}>Unpublish</Button>}
                        <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => remove(r)}>Delete</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
