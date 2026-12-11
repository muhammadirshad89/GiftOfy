import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { listHtml } from '../blog/articleHtml.js';
import { LIST_MARKER, LIST_ROOT_ID } from '../blog/constants.js';
import { regionHtml } from '../blog/embedded.js';
import { listQuery, parseListParams, sanitizeSearch } from '../blog/query.js';
import Breadcrumbs from '../components/Breadcrumbs.jsx';
import JsonLd from '../components/JsonLd.jsx';
import { META_BY_PATH } from '../data/pageMeta.js';
import { listCategories, listPublished } from '../services/blogService.js';
import { breadcrumbLd } from '../seo/jsonld.js';
import useSeo from '../utils/useSeo.js';

const TRAIL = [['Home', '/'], ['Blog', '/blog']];

/** Same rule as the article page: the first render equals the server HTML, otherwise load in the browser. */
function initialView(key) {
  const html = regionHtml(LIST_ROOT_ID);
  if (html === null) return { key, status: 'template', html: LIST_MARKER }; // build-time render
  if (html.includes(`data-key="${key.replace(/&/g, '&amp;')}"`)) return { key, status: 'ready', html };
  return { key, status: 'loading', html: html.includes('BLOG_LIST') ? LIST_MARKER : '' };
}

export default function BlogListPage() {
  const meta = META_BY_PATH['/blog'];
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const params = parseListParams(sp);
  const key = listQuery(params);
  const [view, setView] = useState(() => initialView(key));
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (view.key === key && view.status === 'ready') return undefined;
    let live = true;
    setView((v) => ({ ...v, key, status: 'loading' }));
    Promise.all([listPublished(params), listCategories()])
      .then(([{ posts, total }, categories]) => { if (live) setView({ key, status: 'ready', html: listHtml({ posts, categories, total, params }) }); })
      .catch((e) => { if (live) setView({ key, status: 'error', html: '', error: e.userMessage || 'We couldn’t load the articles.' }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useSeo({ title: meta.title, description: meta.desc, path: '/blog', noindex: Boolean(params.q) });

  const onClick = (e) => {
    const a = e.target.closest?.('a[href]');
    const href = a?.getAttribute('href') || '';
    if (a && !a.target && e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && href.startsWith('/') && !href.startsWith('//')) { e.preventDefault(); navigate(href); }
  };
  const onSubmit = (e) => {
    if (!e.target.matches?.('form.bp-search')) return;
    e.preventDefault();
    const fd = new FormData(e.target);
    navigate(`/blog${listQuery({ q: sanitizeSearch(fd.get('q')), category: String(fd.get('category') || '') })}`);
  };

  return (
    <section className="wrap bpw">
      <JsonLd data={breadcrumbLd(TRAIL)} />
      <Breadcrumbs trail={TRAIL} />
      <h1>{meta.h1}</h1>
      <p className="lead">Ideas, examples and practical advice for writing greetings and wishes people actually keep — from birthdays and weddings to festivals and thank-yous.</p>
      {mounted && view.status === 'loading' && <p className="mut" role="status">Loading articles…</p>}
      {view.status === 'error' && <p className="err" role="alert">{view.error}</p>}
      {/* eslint-disable-next-line react/no-danger */}
      <div id={LIST_ROOT_ID} onClick={onClick} onSubmit={onSubmit} aria-busy={view.status === 'loading'} dangerouslySetInnerHTML={{ __html: view.html }} suppressHydrationWarning />
    </section>
  );
}
