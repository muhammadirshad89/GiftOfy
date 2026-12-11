import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { articleHtml } from '../blog/articleHtml.js';
import { ARTICLE_MARKER, ARTICLE_ROOT_ID, TEMPLATE_SLUG } from '../blog/constants.js';
import { readEmbedded, regionHtml } from '../blog/embedded.js';
import { canonicalOf, seoForPost } from '../blog/jsonld.js';
import { getPublishedPost } from '../services/blogService.js';
import useSeo from '../utils/useSeo.js';
import NotFoundPage from './NotFoundPage.jsx';

const metaOf = (post) => { const s = seoForPost(post); return { slug: post.slug, title: s.title, description: s.description, canonical: canonicalOf(post) }; };

/**
 * The first render must equal the server HTML or hydration breaks:
 *  - build-time template (no document): the placeholder comment the edge later replaces;
 *  - server-rendered article for THIS slug (the edge injected it): reuse it verbatim;
 *  - anything else (client-side navigation, or the edge could not render): load it in the browser.
 */
function initialView(slug) {
  if (slug === TEMPLATE_SLUG) return { status: 'template', html: ARTICLE_MARKER, meta: null };
  const html = regionHtml(ARTICLE_ROOT_ID);
  const data = readEmbedded();
  if (html && data?.slug === slug && html.includes(`data-slug="${slug}"`)) return { status: 'ready', html, meta: data };
  return { status: 'loading', html: html && html.includes('BLOG_ARTICLE') ? ARTICLE_MARKER : '', meta: null };
}

function Article({ slug }) {
  const navigate = useNavigate();
  const [view, setView] = useState(() => initialView(slug));
  const [mounted, setMounted] = useState(false); // the "loading" text must not exist in the hydration render
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (view.status !== 'loading') return undefined;
    let live = true;
    getPublishedPost(slug)
      .then(({ post, related }) => {
        if (!live) return;
        setView(post ? { status: 'ready', html: articleHtml({ post, related }), meta: metaOf(post) } : { status: 'missing', html: '', meta: null });
      })
      .catch((e) => { if (live) setView({ status: 'error', html: '', meta: null, error: e.userMessage || 'We couldn’t load this article.' }); });
    return () => { live = false; };
  }, [slug, view.status]);

  useSeo({ title: view.meta?.title, description: view.meta?.description, path: `/blog/${slug}`, canonical: view.meta?.canonical, noindex: view.status === 'missing' || view.status === 'error' });

  if (view.status === 'missing') return <NotFoundPage message="That article could not be found." />;

  const onClick = (e) => {
    const copy = e.target.closest?.('[data-copy-link]');
    if (copy) {
      const url = copy.getAttribute('data-copy-link');
      const done = () => { copy.textContent = 'Copied!'; setTimeout(() => { copy.textContent = 'Copy link'; }, 2000); };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, () => window.prompt('Copy this link', url));
      else window.prompt('Copy this link', url);
      return;
    }
    const a = e.target.closest?.('a[href]');
    const href = a?.getAttribute('href') || '';
    if (a && !a.target && e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && href.startsWith('/') && !href.startsWith('//')) {
      e.preventDefault();
      navigate(href); // in-app navigation for links inside the article (related posts, breadcrumbs, categories, CTA)
    }
  };

  return (
    <div className="wrap bpw">
      {mounted && view.status === 'loading' && <p className="mut" role="status">Loading article…</p>}
      {view.status === 'error' && <p className="err" role="alert">{view.error}</p>}
      {/* Opaque on purpose: this exact HTML comes from the shared builder (server and browser), so React must not diff it. */}
      {/* eslint-disable-next-line react/no-danger */}
      <div id={ARTICLE_ROOT_ID} onClick={onClick} dangerouslySetInnerHTML={{ __html: view.html }} suppressHydrationWarning />
    </div>
  );
}

export default function BlogPostPage() {
  const { slug } = useParams();
  return <Article key={slug} slug={slug} />;
}
