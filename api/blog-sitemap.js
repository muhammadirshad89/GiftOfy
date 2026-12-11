// Vercel Function behind /sitemap-blog.xml (see the rewrite in vercel.json). Read-only; uses the public anon key.
import { runtimeEnv } from '../src/blog/supabaseRest.js';
import { blogSitemapXml } from '../src/blog/sitemap.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.setHeader('Allow', 'GET, HEAD'); res.end(); return; }
  try {
    const xml = await blogSitemapXml({ env: runtimeEnv(), fetchImpl: fetch });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.end(req.method === 'HEAD' ? undefined : xml);
  } catch {
    // Temporary failure: tell crawlers to retry instead of publishing an empty or stale-looking sitemap.
    res.statusCode = 503;
    res.setHeader('Retry-After', '300');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('The blog sitemap is temporarily unavailable.');
  }
}
