# GiftOfy Blog: setup, deployment and operations

The blog adds an admin-managed article section to the existing site: `/blog` (listing) and `/blog/:slug` (articles), managed under
`/admin/blog`. It reuses the existing Supabase project, Supabase Auth, `admin_users` / `is_admin()`, the admin gate, the design system,
the page registry (`src/data/pageMeta.js`), the SEO helpers (`src/seo/*`) and the Vercel edge middleware. Nothing was replaced.

## 1. One-time Supabase setup (SQL Editor, in order)

1. `supabase/migrations/008_blog_posts.sql` creates the `blog_posts` table, constraints, indexes, triggers, row-level security and
   the `blog_categories()` function.
2. `supabase/migrations/009_blog_images_bucket.sql` creates the `blog-images` storage bucket (public read, admin-only write,
   5 MB, JPEG/PNG/WebP) and its policies.

Both files are safe to re-run. They depend on the existing `schema.sql` (`admin_users`, `is_admin()`, `set_updated_at()`).

Your account must already be in `public.admin_users` (it is if the existing admin dashboard works for you).

**What the database enforces (not just the screens):** anonymous visitors and signed-in non-admins can read *published* posts only and
can never insert, update or delete; only admins can write; `published` posts must have a date and a featured image; slugs are unique and
format-checked; only admins can upload to the bucket. These rules were executed against a real PostgreSQL (see section 6).

## 2. Environment variables

**No new variables.** The edge middleware and the sitemap function read the same two variables the app already uses:

| Name | Notes |
|---|---|
| `VITE_SUPABASE_URL` | already set |
| `VITE_SUPABASE_ANON_KEY` | already set. This is the public *anon* key. The service-role key is never used anywhere in this project. |

They must be available to the **running** deployment (Vercel → Settings → Environment Variables, enabled for Production and, for
testing, Preview). `SUPABASE_URL` / `SUPABASE_ANON_KEY` are also accepted as alternatives.
If they are missing at runtime, `/blog` and `/blog/:slug` answer **503** (with `Retry-After`) instead of misleading 404s.

## 3. Deploying (you push; nothing here deploys automatically)

1. Run the two SQL files (section 1).
2. Apply the change to your repo. Either `git apply` the supplied patch (`git am` keeps the commit) or copy the files from the ZIP.
3. `npm ci && npm test && npm run build` locally (the build also pre-renders and writes both blog templates).
4. Push a branch and let Vercel create a **Preview** deployment. Check it (section 4). Then merge to `main`.
5. Search Console: submit **`https://giftofy.vercel.app/sitemap-blog.xml`** once (Sitemaps → Add a new sitemap). `sitemap.xml` is unchanged
   apart from one added URL, `/blog`. `robots.txt` now lists both sitemaps.

## 4. Verify on the Preview deployment (replace `PREVIEW`)

```powershell
curl.exe -sI https://PREVIEW/blog                          # 200, text/html
curl.exe -s  https://PREVIEW/sitemap-blog.xml              # 200, application/xml (empty urlset until you publish)
curl.exe -sI https://PREVIEW/blog/this-does-not-exist      # 404
curl.exe -sI https://PREVIEW/admin/blog                    # 200 (a private screen; its HTML says noindex)
curl.exe -s  https://PREVIEW/ads.txt                       # unchanged: google.com, pub-6145547842489065, DIRECT, f08c47fec0942fa0
```

Then create and publish a test article in `/admin/blog` and check:

```powershell
curl.exe -s https://PREVIEW/blog/YOUR-SLUG | Select-String "<h1>|<title>|rel=\"canonical\"|application/ld\+json"   # title, H1, canonical and JSON-LD are in the raw HTML
curl.exe -s https://PREVIEW/sitemap-blog.xml                                                                       # the post is listed
```

In a real browser, open `/blog/YOUR-SLUG` with DevTools open: the Console must show **no hydration warnings**; copy-link and the related
links must work; the page must not flash/re-render on load. Unpublish the post: within about two minutes `curl -I` returns 404 and the
sitemap entry disappears.

## 5. Day-to-day use

* **Admin → Blog management** (button on the existing dashboard, or `/admin/blog`). *New post* → write → **Save as draft** → **Preview** →
  **Publish blog**. Published posts show **Update published blog** and **Unpublish**. **Delete** always asks for confirmation.
* Drafts are invisible to the public: the database hides them, the page answers 404 and they are never in a sitemap.
* The **title is the page's only H1**. Use H2/H3 in the body. An H1 typed in the editor is converted to H2 on save.
* Publishing needs a featured image. Images are resized (max 1600 px) and converted to WebP in the browser before upload.
* **Freshness:** the browser views update immediately; the edge-rendered HTML (what crawlers get) can be cached for up to about two minutes
  (`s-maxage=60` + 60 s stale-while-revalidate, set in `src/blog/edge.js`), so unpublishing takes effect within roughly that time.

### Writing for search and AI answers (guidance, not a guarantee)

Answer the question in the first paragraph; use descriptive H2/H3 headings (questions work well); add a short FAQ-style section where a
reader would ask follow-ups; link to the relevant GiftOfy page (the call-to-action under each article is chosen from the category/tags/title,
e.g. a "birthday" article links to the birthday wish creator); keep claims accurate; avoid filler. Nothing here guarantees indexing,
rankings, AdSense approval or citations by AI assistants.

## 6. Tests

```powershell
npm test                      # 31 files / 288 tests, including the blog (security, edge, hydration, admin, public, sitemap)
npm run build                 # also writes dist/_pre/blog.html and dist/_pre/_blog-article.html
```

Database rules (optional, needs a throwaway PostgreSQL, never your Supabase project): `supabase/tests/run-blog-rls.sh`
runs `00_supabase_stubs.sql`, `schema.sql`, both migrations (twice, to prove they are re-runnable) and `blog_rls.test.sql` (47 checks).

### What was and was NOT verified

Verified by automated tests here: the allow-list renderer and XSS handling, validation, SEO/JSON-LD values, edge responses (200/404/503,
drafts hidden, hostile input), hydration of the edge output in jsdom, admin flows, the public pages, the sitemap function, config
invariants, and the database policies on a real PostgreSQL.

**Not verified (needs you):** behaviour on Vercel's real edge (use the Preview checks above), real-browser hydration and rendering,
layout on real phones/tablets (the CSS rules are asserted statically only), Lighthouse/Core Web Vitals numbers, Search Console, and the
actual Supabase project (storage upload through your project, your admin login).

Manual QA checklist: article on a phone and a tablet; admin editor on a phone (toolbar scrolls, image upload, table insert); long titles;
article with and without a featured image; keyboard-only navigation of the editor toolbar and the blog.

## 7. Architecture notes

* **Why edge rendering:** posts are created at any time and the build never talks to the database (kept as is). `middleware.js` hands
  `/blog` and `/blog/:slug` to `src/blog/edge.js`, which queries Supabase with the public key (row-level security means only published
  posts are visible), fills the build-time templates `dist/_pre/blog.html` / `dist/_pre/_blog-article.html`, applies the post's own
  title/description/canonical/Open Graph via the existing `applySeo`, and answers 200, 404 (missing, draft, deleted, bad slug) or 503
  (database unavailable: retry later, never an indexable empty page).
* **Safe content:** posts are stored as the editor's JSON document and rendered by an allow-list renderer (`src/blog/render.js`). Raw HTML
  is never stored or trusted; text is escaped, URLs are validated, unknown node types are dropped.
* **No flash on load:** the same pure functions (`src/blog/articleHtml.js`) build the article/list HTML on the server and in the browser, and
  the page hydrates onto the server's DOM.
* **Editor:** TipTap (ProseMirror), loaded only by the admin editor page in its own lazy chunk (about 373 KB / 120 KB gzip, admins only). The public
  main bundle grew by 1.3 KB (0.4 KB gzip) and `global.css` by about 5 KB.
* **Rollback:** revert the change in git. The database objects can stay (nothing else uses them); to remove them,
  `drop table public.blog_posts; drop function public.blog_categories(); drop function public.blog_tags_ok(text[]);
  drop function public.blog_posts_before_write();` and delete the `blog-images` bucket in the Supabase dashboard.
