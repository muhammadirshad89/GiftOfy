// Renders an editor document (ProseMirror/TipTap JSON) to HTML through an ALLOW-LIST. Nothing from the
// document is ever emitted unless it is a known node/mark type, text is always escaped, and URLs go through
// safeUrl(). There is no HTML sanitizer to bypass because raw HTML is never stored or trusted: a crafted
// document can at worst produce less output. Pure string work, so it is identical in the browser, Node and
// the Vercel edge runtime (and therefore server and client markup match exactly).
import { esc, safeUrl } from './html.js';
import { slugify } from './slug.js';

const MAX_DEPTH = 24;
const MAX_NODES = 20000;
const clampInt = (v, lo, hi, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

function renderText(node) {
  let out = esc(node.text);
  for (const mark of node.marks || []) {
    if (mark?.type === 'italic') out = `<em>${out}</em>`;
    else if (mark?.type === 'bold') out = `<strong>${out}</strong>`;
    else if (mark?.type === 'link') {
      const href = safeUrl(mark.attrs?.href);
      if (href) out = `<a href="${esc(href)}"${/^https?:/i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${out}</a>`;
    }
  }
  return out;
}

const plainOf = (node) => (node.type === 'text' ? node.text || '' : (node.content || []).map(plainOf).join(''));

/** @returns {{html: string, headings: {level: 2|3, text: string, id: string}[], text: string}} */
export function renderDoc(doc) {
  const headings = [];
  const used = new Map();
  const textParts = [];
  let nodes = 0;

  const headingId = (text) => {
    const base = slugify(text) || 'section';
    const n = used.get(base) || 0;
    used.set(base, n + 1);
    return n ? `${base}-${n + 1}` : base;
  };

  const children = (node, depth) => (Array.isArray(node.content) ? node.content.map((c) => block(c, depth + 1)).join('') : '');

  function block(node, depth) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH || ++nodes > MAX_NODES) return '';
    switch (node.type) {
      case 'text': textParts.push(node.text || ''); return renderText(node);
      case 'hardBreak': return '<br>';
      case 'paragraph': { const inner = children(node, depth); if (inner) textParts.push('\n'); return inner ? `<p>${inner}</p>` : ''; }
      case 'heading': {
        const text = plainOf(node).trim();
        if (!text) return '';
        const level = Number(node.attrs?.level) === 2 ? 2 : 3; // H1 is the post title; H1 in the body becomes H2; H4+ becomes H3
        const lvl = Number(node.attrs?.level) === 1 ? 2 : level;
        const id = headingId(text);
        headings.push({ level: lvl, text, id });
        textParts.push(`\n${text}\n`);
        return `<h${lvl} id="${esc(id)}">${children(node, depth)}</h${lvl}>`;
      }
      case 'blockquote': return `<blockquote>${children(node, depth)}</blockquote>`;
      case 'bulletList': return `<ul>${children(node, depth)}</ul>`;
      case 'orderedList': return `<ol>${children(node, depth)}</ol>`;
      case 'listItem': return `<li>${children(node, depth)}</li>`;
      case 'horizontalRule': return '<hr>';
      case 'codeBlock': return `<pre><code>${esc(plainOf(node))}</code></pre>`;
      case 'image': {
        const src = safeUrl(node.attrs?.src, { httpsOnly: true });
        if (!src) return '';
        const w = clampInt(node.attrs?.width, 1, 6000, 0);
        const h = clampInt(node.attrs?.height, 1, 6000, 0);
        const caption = String(node.attrs?.caption ?? '').trim();
        return `<figure class="bp-fig"><img src="${esc(src)}" alt="${esc(node.attrs?.alt ?? '')}" loading="lazy" decoding="async"${w && h ? ` width="${w}" height="${h}"` : ''}>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
      }
      case 'table': return `<div class="bp-table"><table><tbody>${children(node, depth)}</tbody></table></div>`;
      case 'tableRow': return `<tr>${children(node, depth)}</tr>`;
      case 'tableHeader': case 'tableCell': {
        const tag = node.type === 'tableHeader' ? 'th' : 'td';
        const cs = clampInt(node.attrs?.colspan, 1, 12, 1);
        const rs = clampInt(node.attrs?.rowspan, 1, 12, 1);
        return `<${tag}${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}>${children(node, depth)}</${tag}>`;
      }
      case 'doc': return children(node, depth);
      default: return children(node, depth); // unknown node type: drop the wrapper, keep (already allow-listed) children
    }
  }

  const html = doc && typeof doc === 'object' ? block(doc, 0) : '';
  return { html, headings, text: textParts.join(' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim() };
}

export const wordCount = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);
/** Whole minutes at ~200 words/minute, never less than 1. */
export const readingMinutes = (text) => Math.max(1, Math.round(wordCount(text) / 200));

/** Counts level-1 headings in the body (the title is the page's only H1). */
export function countH1(doc) {
  let n = 0;
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'heading' && Number(node.attrs?.level) === 1) n += 1;
    (node.content || []).forEach(walk);
  }(doc));
  return n;
}

/** Returns a copy of the document with every body H1 turned into an H2, plus whether anything changed. */
export function normalizeDoc(doc) {
  let changed = false;
  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    const copy = { ...node };
    if (copy.type === 'heading' && Number(copy.attrs?.level) === 1) { copy.attrs = { ...copy.attrs, level: 2 }; changed = true; }
    if (Array.isArray(copy.content)) copy.content = copy.content.map(walk);
    return copy;
  };
  return { doc: walk(doc), changed };
}

export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };
/** True when the document has no visible text and no image. */
export function isDocEmpty(doc) {
  const { html, text } = renderDoc(doc);
  return !text.trim() && !html.includes('<img');
}
