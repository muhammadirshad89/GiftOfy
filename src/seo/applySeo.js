// Rewrites the SEO-relevant tags (title, description, robots, canonical, Open Graph and Twitter text) of an HTML document
// string. Pure string work so it runs unchanged in the Vercel edge runtime (middleware.js) and in Node (scripts/prerender.mjs).
// The AdSense scripts and the sitewide JSON-LD are never modified; og:image/twitter:image change only when an image
// is passed (blog posts).
// < and > are escaped as well: titles of blog posts are dynamic content and must never be able to close a tag or the <title>.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const swap = (html, re, replacement) => html.replace(re, () => replacement);

export function applySeo(html, seo, url, { ogType, image } = {}) {
  let out = html;
  out = swap(out, /<title>.*?<\/title>/s, `<title>${esc(seo.title)}</title>`);
  out = swap(out, /<meta name="description" content=".*?">/s, `<meta name="description" content="${esc(seo.description)}">`);
  out = swap(out, /<meta name="robots" content=".*?">/s, `<meta name="robots" content="${seo.robots}">`);
  out = swap(out, /<link rel="canonical" href=".*?">/s, `<link rel="canonical" href="${esc(url)}">`);
  out = swap(out, /<meta property="og:url" content=".*?">/s, `<meta property="og:url" content="${esc(url)}">`);
  out = swap(out, /<meta property="og:title" content=".*?">/s, `<meta property="og:title" content="${esc(seo.title)}">`);
  out = swap(out, /<meta property="og:description" content=".*?">/s, `<meta property="og:description" content="${esc(seo.social)}">`);
  out = swap(out, /<meta name="twitter:title" content=".*?">/s, `<meta name="twitter:title" content="${esc(seo.title)}">`);
  out = swap(out, /<meta name="twitter:description" content=".*?">/s, `<meta name="twitter:description" content="${esc(seo.social)}">`);
  if (image && /^https:\/\//.test(image)) {
    out = swap(out, /<meta property="og:image" content=".*?">/s, `<meta property="og:image" content="${esc(image)}">`);
    out = swap(out, /<meta name="twitter:image" content=".*?">/s, `<meta name="twitter:image" content="${esc(image)}">`);
  }
  if (ogType) out = swap(out, /<meta property="og:type" content=".*?">/s, `<meta property="og:type" content="${ogType}">`);
  return out;
}
