// The public blog as a visitor's browser renders it WITHOUT server HTML (client-side navigation, or the edge could not render).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { blogDb, resetBlogDb } from '../test/fakeBlogSupabase.js';
import { makeCards, makePost } from '../blog/fixtures.js';

vi.mock('../lib/supabase.js', async () => import('../test/fakeBlogSupabase.js'));
beforeAll(() => { window.scrollTo = () => {}; });
const at = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const meta = (sel, attr = 'content') => document.head.querySelector(sel)?.getAttribute(attr);

const POST = makePost();
const DRAFT = makePost({ id: 'draft-1', slug: 'my-secret-draft', title: 'My secret draft post', status: 'draft', published_at: null });
beforeEach(() => resetBlogDb({ posts: [POST, DRAFT, ...makeCards(11)] }));

describe('/blog listing in the browser', () => {
  it('loads published posts only (never a draft), with featured post, categories and search', async () => {
    at('/blog');
    expect(await screen.findByRole('heading', { level: 1, name: 'GiftOfy Blog' })).toBeTruthy();
    await screen.findByRole('search');
    expect(document.querySelectorAll('.bp-featured')).toHaveLength(1);
    expect(document.querySelectorAll('.bp-card').length).toBe(9);
    expect(screen.queryByText('My secret draft post')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Categories' })).toBeTruthy();
    expect(blogDb().calls.every((c) => c === 'select')).toBe(true);        // reads only; nothing was written
  });
  it('shows page 2 from the URL, and a link click filters by category without a reload', async () => {
    at('/blog?page=2');
    await waitFor(() => expect(document.querySelector('.bp-count')?.textContent).toMatch(/page 2 of 2/));
    expect(document.querySelectorAll('.bp-featured')).toHaveLength(0);
  });
  it('clicking a category link updates the list in place', async () => {
    at('/blog');
    const nav = await screen.findByRole('navigation', { name: 'Categories' });
    await act(async () => { fireEvent.click(within(nav).getByRole('link', { name: /Weddings/ })); });
    await waitFor(() => expect(document.querySelector('.bp-count')?.textContent).toMatch(/articles?/));
    const cards = [...document.querySelectorAll('.bp-card .bp-cat')].map((e) => e.textContent);
    expect(cards.length).toBeGreaterThan(0);
    expect(new Set(cards)).toEqual(new Set(['Weddings']));
  });
  it('searching by submitting the form shows matching posts, a friendly empty state otherwise, and is noindex', async () => {
    at('/blog');
    const form = await screen.findByRole('search');
    await act(async () => { fireEvent.change(within(form).getByRole('searchbox'), { target: { value: 'Post number 3' } }); fireEvent.submit(form); });
    await waitFor(() => expect(document.querySelectorAll('.bp-card').length).toBe(1));
    expect(meta('meta[name="robots"]')).toBe('noindex,nofollow');
    const form2 = screen.getByRole('search');
    await act(async () => { fireEvent.change(within(form2).getByRole('searchbox'), { target: { value: 'zzzzzz' } }); fireEvent.submit(form2); });
    expect(await screen.findByText('No articles found')).toBeTruthy();
  });
  it('shows the empty state when nothing is published, and an error message if the database fails', async () => {
    resetBlogDb({ posts: [DRAFT] });
    at('/blog');
    expect(await screen.findByText('No articles yet')).toBeTruthy();
  });
  it('is an error message (not a blank page) when the database call fails', async () => {
    resetBlogDb({ posts: [POST], failures: { select: 'XX000' } });
    at('/blog');
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('/blog/:slug article in the browser', () => {
  it('renders the article with title, byline, body, ToC, share links, CTA and related posts, and sets the page head', async () => {
    at(`/blog/${POST.slug}`);
    expect(await screen.findByRole('heading', { level: 1, name: POST.title })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Table of contents' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toContain('wa.me');
    expect(screen.getByText('Related articles')).toBeTruthy();
    expect(document.querySelector('.bp-cta a.btn').getAttribute('href')).toBe('/create/birthday');
    await waitFor(() => expect(document.title).toBe('Ten Birthday Wishes That Sound Like You · GiftOfy'));
    expect(meta('link[rel="canonical"]', 'href')).toBe(`https://giftofy.vercel.app/blog/${POST.slug}`);
    expect(meta('meta[name="robots"]')).toBe('index,follow,max-image-preview:large');
    expect(document.querySelectorAll('#blog-article-root h1')).toHaveLength(1);
  });
  it('a draft or unknown slug shows the not-found page and asks search engines not to index it', async () => {
    at('/blog/my-secret-draft');
    expect(await screen.findByRole('heading', { level: 1, name: 'That article could not be found.' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('My secret draft post');
    expect(meta('meta[name="robots"]')).toBe('noindex,nofollow');
  });
  it('even a signed-in admin sees a DRAFT as not found on the public URL (previews happen in the admin)', async () => {
    resetBlogDb({ posts: [POST, DRAFT], admin: true });
    at('/blog/my-secret-draft');
    expect(await screen.findByRole('heading', { level: 1, name: 'That article could not be found.' })).toBeTruthy();
  });
  it('navigating from one article to a related one loads the other article', async () => {
    at(`/blog/${POST.slug}`);
    await screen.findByRole('heading', { level: 1, name: POST.title });
    const rel = document.querySelector('.bp-related a[href^="/blog/"]');
    const target = rel.getAttribute('href');
    await act(async () => { rel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    await waitFor(() => expect(document.querySelector('#blog-article-root h1').textContent).not.toBe(POST.title));
    expect(document.querySelector('#blog-article-root article').getAttribute('data-slug')).toBe(target.replace('/blog/', ''));
  });
  it('database failure shows an error instead of a blank page', async () => {
    resetBlogDb({ posts: [POST], failures: { select: 'XX000' } });
    at(`/blog/${POST.slug}`);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
