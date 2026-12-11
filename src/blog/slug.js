export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isValidSlug = (s) => typeof s === 'string' && s.length >= 3 && s.length <= 100 && SLUG_RE.test(s);

/** "Ten Birthday Wishes for Mom & Dad!" -> "ten-birthday-wishes-for-mom-and-dad". Accents are folded; everything else becomes "-". */
export function slugify(input) {
  return String(input ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 100).replace(/-+$/, '');
}
