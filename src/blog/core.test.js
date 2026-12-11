import { describe, expect, it } from 'vitest';
import { renderDoc, readingMinutes, countH1, normalizeDoc, isDocEmpty } from './render.js';
import { esc, safeUrl } from './html.js';
import { slugify, isValidSlug } from './slug.js';

const p = (...c) => ({ type: 'paragraph', content: c });
const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const doc = (...c) => ({ type: 'doc', content: c });

describe('safeUrl', () => {
  it('allows only safe URL forms', () => {
    for (const u of ['https://a.com/x?y=1', 'http://a.com', 'mailto:a@b.co', '/blog/x', '#sec-1']) expect(safeUrl(u), u).toBe(u);
    for (const u of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<b>', 'vbscript:x', '//evil.com', '/\\evil.com', 'ftp://x', 'https://a b.com', '', null, undefined, 5]) expect(safeUrl(u), String(u)).toBe('');
    expect(safeUrl('http://a.com', { httpsOnly: true })).toBe('');
    expect(safeUrl('https://a.com', { httpsOnly: true })).toBe('https://a.com');
  });
});

describe('renderDoc: allow-list and XSS', () => {
  it('escapes text, never emits script, and drops unsafe links but keeps their text', () => {
    const { html } = renderDoc(doc(p(t('<script>alert(1)</script> & "q"'), t(' bad', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]))));
    expect(html).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot; bad</p>');
    expect(html).not.toMatch(/<script|javascript:/i);
  });
  it('escapes attribute values and injected attributes cannot be created', () => {
    const { html } = renderDoc(doc({ type: 'image', attrs: { src: 'https://x.com/a.png', alt: '"><img src=x onerror=alert(1)>', caption: '<b>c</b>' } }));
    expect(html).not.toMatch(/<img src=x|onerror=alert\(1\)>/);
    expect(html).toContain('alt="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).toContain('<figcaption>&lt;b&gt;c&lt;/b&gt;</figcaption>');
  });
  it('rejects non-https and unsafe image sources', () => {
    for (const src of ['http://x.com/a.png', 'javascript:alert(1)', 'data:image/svg+xml,<svg onload=alert(1)>', '/relative.png', undefined]) {
      expect(renderDoc(doc({ type: 'image', attrs: { src } })).html, String(src)).toBe('');
    }
  });
  it('unknown node and mark types produce no tags (children kept, wrapper dropped)', () => {
    const { html } = renderDoc(doc({ type: 'iframe', attrs: { src: 'https://evil.com' }, content: [p(t('inner', [{ type: 'script' }]))] }));
    expect(html).toBe('<p>inner</p>');
  });
  it('external links open safely; internal links stay in-site', () => {
    const { html } = renderDoc(doc(p(t('a', [{ type: 'link', attrs: { href: 'https://example.com' } }]), t('b', [{ type: 'link', attrs: { href: '/create' } }]))));
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">a</a>');
    expect(html).toContain('<a href="/create">b</a>');
  });
  it('is bounded: absurd nesting cannot hang or overflow the stack', () => {
    let node = p(t('x'));
    for (let i = 0; i < 5000; i += 1) node = { type: 'blockquote', content: [node] };
    expect(() => renderDoc(doc(node))).not.toThrow();
  });
  it('garbage input returns empty output rather than throwing', () => {
    for (const bad of [null, undefined, 5, 'x', [], { type: 'doc', content: 'nope' }]) expect(renderDoc(bad).html).toBeTypeOf('string');
  });
});

describe('renderDoc: structure', () => {
  it('demotes body H1 to H2, caps depth at H3, builds unique ids and a heading list', () => {
    const { html, headings } = renderDoc(doc(
      { type: 'heading', attrs: { level: 1 }, content: [t('Same')] },
      { type: 'heading', attrs: { level: 2 }, content: [t('Same')] },
      { type: 'heading', attrs: { level: 3 }, content: [t('Deep')] },
      { type: 'heading', attrs: { level: 5 }, content: [t('Deeper')] },
    ));
    expect(html).not.toContain('<h1');
    expect(headings.map((h) => [h.level, h.id])).toEqual([[2, 'same'], [2, 'same-2'], [3, 'deep'], [3, 'deeper']]);
  });
  it('renders lists, quotes, tables with header cells, and figures with captions', () => {
    const { html } = renderDoc(doc(
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('two'))] }] },
      { type: 'blockquote', content: [p(t('q'))] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2 }, content: [p(t('H'))] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('c'))] }] }] },
      { type: 'image', attrs: { src: 'https://x.co/a.webp', alt: 'A', caption: 'Cap', width: 800, height: 400 } },
    ));
    expect(html).toContain('<ul><li><p>one</p></li></ul>');
    expect(html).toContain('<ol><li><p>two</p></li></ol>');
    expect(html).toContain('<blockquote><p>q</p></blockquote>');
    expect(html).toContain('<th colspan="2"><p>H</p></th>');
    expect(html).toContain('<figure class="bp-fig"><img src="https://x.co/a.webp" alt="A" loading="lazy" decoding="async" width="800" height="400"><figcaption>Cap</figcaption></figure>');
  });
  it('reading time is words/200, minimum one minute', () => {
    expect(readingMinutes('word '.repeat(10))).toBe(1);
    expect(readingMinutes('word '.repeat(650))).toBe(3);
  });
  it('countH1 / normalizeDoc / isDocEmpty', () => {
    const d = doc({ type: 'heading', attrs: { level: 1 }, content: [t('A')] }, { type: 'heading', attrs: { level: 1 }, content: [t('B')] });
    expect(countH1(d)).toBe(2);
    const n = normalizeDoc(d);
    expect(n.changed).toBe(true); expect(countH1(n.doc)).toBe(0); expect(countH1(d)).toBe(2); // original untouched
    expect(isDocEmpty(doc(p()))).toBe(true);
    expect(isDocEmpty(doc(p(t('x'))))).toBe(false);
  });
});

describe('slug + escape helpers', () => {
  it('slugify folds accents/symbols and is always valid', () => {
    expect(slugify('Ten Birthday Wishes for Mom & Dad!')).toBe('ten-birthday-wishes-for-mom-and-dad');
    expect(slugify('Café   Ünïcode — ok')).toBe('cafe-unicode-ok');
    expect(slugify('  --  ')).toBe('');
    expect(isValidSlug(slugify('A'.repeat(300) + ' b'))).toBe(true);
    for (const s of ['ab', 'Has-Caps', 'a_b', '-a-b', 'a--b', '_article', 'a b']) expect(isValidSlug(s), s).toBe(false);
  });
  it('esc handles all five characters', () => expect(esc(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;'));
});
