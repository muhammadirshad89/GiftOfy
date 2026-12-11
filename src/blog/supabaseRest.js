// Minimal, read-only PostgREST client for the edge (middleware + the sitemap function), where the browser SDK is too heavy.
// It only ever uses the PUBLIC anon key, so the database's row-level security decides what it can see: published posts.
export class SupabaseUnavailable extends Error {}

/** Runtime configuration from the platform's environment variables. Names match the ones the app already uses. */
export function runtimeEnv(penv = (typeof process !== 'undefined' ? process.env : {})) {
  return { url: penv.VITE_SUPABASE_URL || penv.SUPABASE_URL || '', key: penv.VITE_SUPABASE_ANON_KEY || penv.SUPABASE_ANON_KEY || '' };
}

/**
 * GET {url}/rest/v1/{path}. Throws SupabaseUnavailable on missing configuration, a non-2xx answer, a timeout or any
 * network error, so callers can tell "the database is down" (503, retry later) apart from "there is no such post" (404).
 */
export async function restGet(env, fetchImpl, path, { count = false, timeoutMs = 4000 } = {}) {
  if (!env?.url || !env?.key) throw new SupabaseUnavailable('Supabase is not configured for the edge runtime.');
  if (!/^https:\/\//i.test(env.url)) throw new SupabaseUnavailable('Supabase URL must be https.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${env.url.replace(/\/+$/, '')}/rest/v1/${path}`, {
      headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, Accept: 'application/json', ...(count ? { Prefer: 'count=exact' } : {}) },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new SupabaseUnavailable(`Supabase answered HTTP ${res.status}.`);
    const total = count ? Number((res.headers.get('content-range') || '').split('/')[1]) : NaN;
    return { rows: await res.json(), total: Number.isFinite(total) ? total : null };
  } catch (e) {
    throw e instanceof SupabaseUnavailable ? e : new SupabaseUnavailable(e?.message || 'Network error.');
  } finally { clearTimeout(timer); }
}
