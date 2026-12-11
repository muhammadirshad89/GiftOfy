// The decisive test for the dynamic pages: take what the edge handler ACTUALLY returns for /blog/:slug and /blog, put it in
// the document the way a browser would, and hydrate the real <App/> on it. Hydration must not report a mismatch, must
// REUSE the server's DOM nodes (no flash, no duplicate content), and the page must stay interactive.
// (jsdom is not a real browser: this proves React's hydration logic on this exact markup; a Preview check in a real
// browser is still listed in the delivery notes.)
import { StrictMode, act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { BrowserRouter } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { applySeo } from '../seo/applySeo.js';
import { seoForPath } from '../seo/routes.js';
import { fakePostgrest, ANON_KEY, SUPABASE_URL } from '../test/fakePostgrest.js';
import indexHtml from '../../index.html?raw';
import { TEMPLATE_SLUG } from './constants.js';
import { handleBlog } from './edge.js';
import { makeCards, makePost } from './fixtures.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const MOUNT = '<div id="root"></div>';
const MISMATCH = /hydrat|did not match|mismatch|Expected server HTML/i;
const wait = (ms = 400) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let listTpl; let articleTpl;

// Server-render the app at a path the way scripts/prerender.mjs does (lazy pages must resolve before the HTML is complete).
async function ssr(path) {
  for (let i = 0; i < 50; i += 1) {
    const html = renderToString(<StaticRouter location={path}><App /></StaticRouter>);
    if (!html.includes('role="status">Loading')) return html;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('page did not resolve');
}
const wrap = (body) => indexHtml.replace(/\r\n/g, '\n').replace(MOUNT, () => `<div id="root" data-prerendered="1">${body}</div>`);

beforeAll(async () => {
  listTpl = applySeo(wrap(await ssr('/blog')), seoForPath('/blog'), 'https://giftofy.vercel.app/blog');
  articleTpl = applySeo(wrap(await ssr(`/blog/${TEMPLATE_SLUG}`)), seoForPath('/blog'), 'https://giftofy.vercel.app/blog');
}, 30000);
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

async function edgeHtml(path, posts) {
  const db = fakePostgrest(posts);
  const url = new URL(`https://giftofy.vercel.app${path}`);
  const res = await handleBlog({
    url, env: { url: SUPABASE_URL, key: ANON_KEY }, fetchImpl: db.fetchImpl,
    loadPre: async (p) => (p === '/blog' ? listTpl : articleTpl), loadShell: async () => indexHtml,
    notFound: async () => new Response('nf', { status: 404 }),
  });
  expect(res.status).toBe(200);
  return res.text();
}

async function hydrateAt(path, html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = `<div id="root">${parsed.getElementById('root').innerHTML}</div>`;
  const data = parsed.getElementById('blog-data');
  if (data) document.body.append(document.importNode(data, true));
  window.history.pushState({}, '', path);
  const container = document.getElementById('root');
  const before = { region: container.querySelector('#blog-article-root, #blog-list-root'), h1: container.querySelector('h1'), footer: container.querySelector('footer') };
  const regionHtmlBefore = before.region.innerHTML;
  const consoleErrors = []; const recoverable = [];
  vi.spyOn(console, 'error').mockImplementation((...a) => consoleErrors.push(a.map(String).join(' ')));
  let root;
  await act(async () => { root = hydrateRoot(container, <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>, { onRecoverableError: (e) => recoverable.push(String(e?.message || e)) }); });
  await wait();
  return { container, before, regionHtmlBefore, consoleErrors, recoverable, root };
}

describe('hydrating the edge-rendered article page', () => {
  const post = makePost();
  it('hydrates with no mismatch, reuses the server DOM and leaves the article text unchanged', async () => {
    const html = await edgeHtml(`/blog/${post.slug}`, [post, ...makeCards(4)]);
    const r = await hydrateAt(`/blog/${post.slug}`, html);
    expect(r.recoverable).toEqual([]);
    expect(r.consoleErrors.filter((m) => MISMATCH.test(m))).toEqual([]);
    expect(r.before.h1).not.toBeNull();
    expect(r.container.querySelector('h1')).toBe(r.before.h1);                       // same node: hydrated, not rebuilt
    expect(r.container.querySelector('footer')).toBe(r.before.footer);
    expect(r.container.querySelector('#blog-article-root')).toBe(r.before.region);
    expect(r.container.querySelector('#blog-article-root').innerHTML).toBe(r.regionHtmlBefore); // content untouched
    expect(r.container.querySelectorAll('h1')).toHaveLength(1);
    expect(r.container.textContent.split('Ten Birthday Wishes That Sound Like You').length - 1).toBeGreaterThanOrEqual(1);
    expect(r.container.textContent).not.toContain('Loading article');
    await act(async () => { r.root.unmount(); });
  });
  it('stays interactive: Copy link copies the URL, and in-article links navigate without a page reload', async () => {
    const html = await edgeHtml(`/blog/${post.slug}`, [post, ...makeCards(4)]);
    const r = await hydrateAt(`/blog/${post.slug}`, html);
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const copy = r.container.querySelector('[data-copy-link]');
    await act(async () => { copy.click(); });
    expect(writeText).toHaveBeenCalledWith(`https://giftofy.vercel.app/blog/${post.slug}`);
    await wait(50);
    expect(copy.textContent).toBe('Copied!');
    const crumb = r.container.querySelector('.crumbs a[href="/blog"]');
    await act(async () => { crumb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    await wait();
    expect(window.location.pathname).toBe('/blog');                                    // router navigated; no full reload
    await act(async () => { r.root.unmount(); });
  });
});

describe('hydrating the edge-rendered listing page', () => {
  it('hydrates with no mismatch and keeps the server-rendered cards', async () => {
    const html = await edgeHtml('/blog', [makePost(), ...makeCards(11)]);
    const r = await hydrateAt('/blog', html);
    expect(r.recoverable).toEqual([]);
    expect(r.consoleErrors.filter((m) => MISMATCH.test(m))).toEqual([]);
    expect(r.container.querySelector('#blog-list-root')).toBe(r.before.region);
    expect(r.container.querySelector('#blog-list-root').innerHTML).toBe(r.regionHtmlBefore);
    expect(r.container.querySelectorAll('h1')).toHaveLength(1);
    expect(r.container.querySelectorAll('.bp-card').length).toBe(9);
    await act(async () => { r.root.unmount(); });
  });
  it('NEGATIVE CONTROL: hydrating against wrong server markup IS detected (the check can fail)', async () => {
    const r = await hydrateAt('/blog', '<div id="root"><div id="blog-list-root">x</div><p>this is not what the client renders</p></div>'.replace('<div id="root">', '<body><div id="root" data-prerendered="1">').concat('</body>'));
    expect(r.recoverable.length + r.consoleErrors.filter((m) => MISMATCH.test(m)).length).toBeGreaterThan(0);
    await act(async () => { r.root.unmount(); });
  });
});

