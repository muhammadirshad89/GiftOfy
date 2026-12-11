// Runs the REAL editor configuration headlessly and pushes its output through the allow-list renderer.
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { blogExtensions } from './editorExtensions.js';
import { renderDoc, countH1, normalizeDoc } from './render.js';

const make = (content) => new Editor({ extensions: blogExtensions(), content });
describe('editor extensions <-> renderer', () => {
  it('every feature the toolbar offers survives the round trip to HTML', () => {
    const ed = make(`<h1>Big</h1><h2>Two</h2><h3>Three</h3><p>Hello <strong>bold</strong> <em>ital</em> <a href="https://example.com/x">link</a></p>
      <ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol><blockquote><p>quote</p></blockquote>
      <table><tbody><tr><th>H</th><th>H2</th></tr><tr><td>c1</td><td>c2</td></tr></tbody></table>
      <img src="https://x.test/a.webp" alt="Alt text" data-caption="x">`);
    const { html, headings } = renderDoc(ed.getJSON());
    expect(html).toMatch(/<h2 id="big">Big<\/h2>/);                    // H1 in the body is demoted
    expect(html).toContain('<h2 id="two">Two</h2>'); expect(html).toContain('<h3 id="three">Three</h3>');
    expect(html).toContain('<strong>bold</strong>'); expect(html).toContain('<em>ital</em>');
    expect(html).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">link</a>');
    expect(html).toContain('<ul><li><p>a</p></li></ul>'); expect(html).toContain('<ol><li><p>b</p></li></ol>');
    expect(html).toContain('<blockquote><p>quote</p></blockquote>');
    expect(html).toMatch(/<table><tbody><tr><th><p>H<\/p><\/th><th><p>H2<\/p><\/th><\/tr><tr><td><p>c1<\/p><\/td>/);
    expect(html).toContain('<figure class="bp-fig"><img src="https://x.test/a.webp" alt="Alt text"');
    expect(headings.map((h) => h.level)).toEqual([2, 2, 3]);
    ed.destroy();
  });
  it('image captions and sizes set through the editor commands reach the figure', () => {
    const ed = make('<p>x</p>');
    ed.commands.setImage({ src: 'https://x.test/p.webp', alt: 'A cake', caption: 'Our cake', width: 800, height: 400 });
    const { html } = renderDoc(ed.getJSON());
    expect(html).toContain('<img src="https://x.test/p.webp" alt="A cake" loading="lazy" decoding="async" width="800" height="400"><figcaption>Our cake</figcaption>');
    ed.destroy();
  });
  it('the editor refuses unsafe links, and the renderer would drop them anyway (defence in depth)', () => {
    const ed = make('<p>t</p>');
    ed.commands.selectAll();
    ed.commands.setLink({ href: 'javascript:alert(1)' });
    expect(JSON.stringify(ed.getJSON())).not.toContain('javascript:');
    expect(renderDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] }).html).toBe('<p>x</p>');
    ed.destroy();
  });
  it('normalizing a document typed with H1s leaves none', () => {
    const ed = make('<h1>One</h1><p>x</p><h1>Two</h1>');
    expect(countH1(ed.getJSON())).toBe(2);
    expect(countH1(normalizeDoc(ed.getJSON()).doc)).toBe(0);
    ed.destroy();
  });
  it('content is a plain JSON object that satisfies the database CHECK (jsonb object)', () => {
    const ed = make('<p>x</p>');
    const json = ed.getJSON();
    expect(json).toBeTypeOf('object'); expect(Array.isArray(json)).toBe(false); expect(json.type).toBe('doc');
    ed.destroy();
  });
});
